import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TestResponseKey, testLogger } from '@kiotajs/testing';
import {
  inject,
  Application,
  ApplicationError,
  HttpError,
  ResponseValidationError,
  reply,
  type ResponseInfo,
  type ResponseMismatchHandler,
  type StandardSchema,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Id = z.object({ id: z.string() });

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

describe('Response validation', () => {
  it('refuses a mismatch by default', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/',
      { responses: { 200: Order } },
      (): unknown => ({ id: 1 }),
    );
    await app.start();
    await expect(engine.send('GET', '/')).rejects.toThrow(
      ResponseValidationError,
    );
  });

  it.each(['test', 'off'])('refuses an unknown mode: %s', (mode) => {
    expect(
      () =>
        new Application(new FakeEngine(), {
          onResponseMismatch: mode as 'warn',
        }),
    ).toThrow(ApplicationError);
  });

  describe('with a function', () => {
    /** An app whose routes answer with a cost price nobody should see. */
    const shop = (onResponseMismatch: ResponseMismatchHandler) => {
      const engine = new FakeEngine();
      const log = testLogger();
      const responses = { 200: Order, 201: Order };
      const wrong = { id: 1, costPrice: 5, at: new Date(0) };
      const app = new Application(engine, { log, onResponseMismatch })
        .get('/', { responses }, (): unknown => wrong)
        .post('/', { responses }, () =>
          reply(201, wrong as unknown, { location: '/1' }),
        )
        .get('/fine', { responses }, () => ({
          id: 'a',
          placedAt: new Date(0),
        }));
      return { engine, app, log };
    };

    it('gives it the error, the body as JSON and the call', async () => {
      const seen: unknown[] = [];
      const { app, engine } = shop((error, body, call) => {
        seen.push([error.status, body, call.method, call.route?.path]);
        return 'instead';
      });
      await using running = app;
      await running.start();
      expect(await engine.send('GET', '/')).toMatchObject({
        status: 200,
        body: 'instead',
      });
      await engine.send('GET', '/fine');
      const body = { id: 1, costPrice: 5, at: '1970-01-01T00:00:00.000Z' };
      expect(seen).toEqual([[200, body, 'GET', '/']]);
    });

    it('sends what it returns with the response’s status and headers', async () => {
      const { app, engine } = shop(async (_error, body) => {
        await Promise.resolve();
        return { id: (body as { id: unknown }).id };
      });
      await using running = app;
      await running.start();
      expect(await engine.send('POST', '/')).toMatchObject({
        status: 201,
        body: { id: 1 },
        headers: { location: '/1' },
      });
    });

    it('sends its reply, or no body when it returns nothing', async () => {
      const { app, engine } = shop((_error, _body, { method }) =>
        method === 'GET' ? reply(202, 'later') : undefined,
      );
      await using running = app;
      await running.start();
      expect(await engine.send('GET', '/')).toMatchObject({
        status: 202,
        body: 'later',
      });
      const posted = await engine.send('POST', '/');
      expect(posted.status).toBe(201);
      expect(posted.body).toBeUndefined();
    });

    it('fails the request with what it throws, or an HttpError it returns', async () => {
      const { app, engine } = shop((error, _body, { method }) => {
        if (method === 'GET') throw error;
        return new HttpError(502);
      });
      await using running = app;
      await running.start();
      await expect(engine.send('GET', '/')).rejects.toThrow(
        ResponseValidationError,
      );
      expect((await engine.send('POST', '/')).status).toBe(502);
    });
  });

  it('gives interceptors what a function returns as the handler would have', async () => {
    const engine = new FakeEngine();
    const instead = { id: 'o1' };
    let seen: unknown;
    await using app = new Application(engine, {
      onResponseMismatch: () => instead,
    })
      .intercept(async (call, next) => (seen = await next.handle(call)))
      .get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      status: 200,
      body: instead,
    });
    expect(seen).toBe(instead);
  });

  it('keeps the status of a plain value a function returns nothing for', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: () => undefined,
    }).get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    const { status, body } = await engine.send('GET', '/');
    expect([status, body]).toEqual([200, undefined]);
  });

  it('fails the request with the mismatch a function returns', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: (error) => error,
    }).get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    await expect(engine.send('GET', '/')).rejects.toThrow(
      ResponseValidationError,
    );
  });

  it('warns on the request’s logger', async () => {
    const engine = new FakeEngine();
    const log = testLogger();
    await using app = new Application(engine, {
      log,
      onResponseMismatch: 'warn',
    })
      .intercept((call, next) => {
        call.addLogFields({ requestId: 'r1' });
        return next.handle(call);
      })
      .get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    await engine.send('GET', '/');
    const warning = log.entries.find(({ level }) => level === 'warn');
    expect(warning?.fields).toEqual({ requestId: 'r1' });
  });

  it('checks what an interceptor sends in place of the handler’s value', async () => {
    const engine = new FakeEngine();
    const User = z.object({ id: z.string() });
    const responses = { 200: User, 203: z.object({ tag: z.string() }) };
    await using app = new Application(engine)
      .get(
        '/cached',
        {
          responses,
          interceptors: [() => ({ id: 'u2', passwordHash: 'x' })],
        },
        () => ({ id: 'u1' }),
      )
      .get(
        '/changed',
        {
          responses,
          interceptors: [
            async (call, next) => {
              const user = (await next.handle(call)) as object;
              return { ...user, id: 7 };
            },
          ],
        },
        () => ({ id: 'u1' }),
      )
      .get(
        '/status',
        {
          responses,
          interceptors: [
            async (call, next) => reply(203, await next.handle(call)),
          ],
        },
        () => ({ id: 'u1' }),
      );
    await app.start();
    expect((await engine.send('GET', '/cached')).body).toEqual({ id: 'u2' });
    await expect(engine.send('GET', '/changed')).rejects.toThrow(/sent 200/);
    await expect(engine.send('GET', '/status')).rejects.toThrow(/sent 203/);
  });

  it('runs the schema once for a body the interceptors leave alone', async () => {
    const engine = new FakeEngine();
    const Price = z.object({ amount: z.number().transform((n) => n / 100) });
    await using app = new Application(engine)
      .intercept(async (call, next) => {
        const value = await next.handle(call);
        return reply(200, value, { 'x-seen': 'yes' });
      })
      .get('/', { responses: { 200: Price } }, () => ({ amount: 1250 }));
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      headers: { 'x-seen': 'yes' },
      body: { amount: 12.5 },
    });
  });

  it('sends the declared content type, unless the response has one', async () => {
    const engine = new FakeEngine();
    const csv = { 200: { contentType: 'text/csv' } };
    const Problem = z.object({ reason: z.string() });
    const responses = {
      404: Problem,
      409: { schema: Problem, contentType: 'application/json' },
    };
    await using app = new Application(engine)
      .get('/csv', { responses: csv }, () => 'a,b')
      .get('/own', { responses: csv }, () =>
        reply(200, 'a;b', { 'Content-Type': 'text/x' }),
      )
      .get('/call', { responses: csv }, (call) => {
        call.setHeader('content-type', 'text/y');
        return 'a';
      })
      .get(
        '/blob',
        { responses: csv },
        () => new Blob(['x'], { type: 'text/z' }),
      )
      .get('/gone', { responses }, () => reply(404, { reason: 'x' }))
      .get('/taken', { responses }, () => reply(409, { reason: 'x' }))
      .get('/text', { responses: { 400: z.string() } }, () => reply(400, 'no'))
      .get(
        '/string',
        {
          responses: {
            200: { schema: z.string(), contentType: 'application/json' },
          },
        },
        () => 'on',
      )
      .get('/empty', { responses: { 204: csv[200] } }, () => undefined);
    await app.start();
    const type = async (path: string): Promise<unknown> => {
      const { headers } = await engine.send('GET', path);
      return Object.entries(headers).find(
        ([name]) => name.toLowerCase() === 'content-type',
      )?.[1];
    };
    expect(await type('/csv')).toBe('text/csv; charset=utf-8');
    expect(await type('/own')).toBe('text/x; charset=utf-8');
    expect(await type('/call')).toBe('text/y; charset=utf-8');
    expect(await type('/blob')).toBe('text/z');
    expect(await type('/gone')).toBe('application/problem+json; charset=utf-8');
    expect(await type('/taken')).toBe('application/json; charset=utf-8');
    expect(await type('/text')).toBe('text/plain; charset=utf-8');
    expect(await type('/empty')).toBeUndefined();
    // A JSON value, so it goes out as JSON text, not as the text itself.
    expect(await engine.send('GET', '/string')).toMatchObject({
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: 'on',
    });
  });

  it('fails the request when the body does not match, with throw', async () => {
    const engine = new FakeEngine();
    const outcomes: ResponseInfo[] = [];
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .onResponse((_call, info) => {
        outcomes.push(info);
      })
      .get('/orders/:id', { responses: { 200: Order } }, (): unknown => ({
        id: 7,
        placedAt: 'yesterday',
      }));
    await app.start();

    // Left to the engine, as any error nobody answers: this one rejects.
    const error = await engine
      .send('GET', '/orders/7')
      .catch((thrown: unknown) => thrown);
    expect(outcomes[0]).toMatchObject({ status: undefined, error });
    expect(error).toBeInstanceOf(ResponseValidationError);
    const failure = error as ResponseValidationError;
    expect(failure.route).toBe('GET /orders/:id');
    expect(failure.status).toBe(200);
    expect(failure.issues.map((issue) => issue.path)).toEqual([
      ['id'],
      ['placedAt'],
    ]);
    expect(failure.message).toMatch(
      /^GET \/orders\/:id sent 200, which doesn't match its schema:\n {2}- id: /,
    );
  });

  it('goes to a catch-all, which tells the client nothing, and is logged', async () => {
    const engine = new FakeEngine();
    const log = testLogger();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
      log,
    })
      .exception(Error, 500)
      .get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    const { status, body } = await engine.send('GET', '/');
    expect(status).toBe(500);
    expect(body).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
    expect(log.entries.filter(({ level }) => level === 'error')).toMatchObject([
      {
        message: 'A request failed',
        fields: { err: expect.any(ResponseValidationError) as unknown },
      },
    ]);
  });

  it('checks the body as JSON, so a Date passes as an ISO string', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get('/', { responses: { 200: Order } }, () => ({
      id: 'o1',
      placedAt: new Date(0),
    }));
    await app.start();
    const { status, body } = await engine.send('GET', '/');
    expect(status).toBe(200);
    // Sent as the schema returned it: as JSON, as the client gets it.
    expect(body).toEqual({ id: 'o1', placedAt: new Date(0).toISOString() });
  });

  it('checks against the status the response is sent with', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .post(
        '/created',
        { responses: { 200: z.string(), 201: z.object({ id: z.string() }) } },
        () => reply(201, { id: 'o1' }),
      )
      .post(
        '/wrong',
        { responses: { 201: z.object({ id: z.string() }) } },
        (): unknown => reply(201, 'o1'),
      )
      .post(
        '/status',
        { responses: { 201: z.object({ id: z.string() }) } },
        inject([TestResponseKey], (response): unknown => {
          response.status = 201;
          return 'o1';
        }),
      );
    await app.start();
    expect((await engine.send('POST', '/created')).status).toBe(201);
    await expect(engine.send('POST', '/wrong')).rejects.toThrow(
      /^POST \/wrong sent 201/,
    );
    await expect(engine.send('POST', '/status')).rejects.toThrow(/sent 201/);
  });

  it('refuses a body with a success the route doesn’t document', async () => {
    const log = testLogger();
    const secret = { id: 'o1', passwordHash: 'x' };
    const routes = (app: Application) =>
      app
        .post('/plain', { responses: { 201: Id } }, (): unknown => secret)
        .post(
          '/deleted',
          { responses: { 204: {}, 404: {} } },
          (): unknown => secret,
        )
        .group('/group', { responses: { 201: Id } }, (group) =>
          group.post('/', () => secret),
        );

    const strict = new FakeEngine();
    await using app = routes(new Application(strict));
    await app.start();
    const error: unknown = await strict
      .send('POST', '/plain')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResponseValidationError);
    expect(error).toMatchObject({
      message:
        'POST /plain sent a body with 200, but the successes it documents are 201. Return reply(201, body), or add 200 to its responses.',
      status: 200,
      issues: [],
      documented: [201],
    });
    await expect(strict.send('POST', '/deleted')).rejects.toThrow(
      'are 204. Return reply(204), or',
    );
    await expect(strict.send('POST', '/group')).rejects.toThrow(/are 201/);

    const lenient = new FakeEngine();
    await using warned = routes(
      new Application(lenient, { onResponseMismatch: 'warn', log }),
    );
    await warned.start();
    expect((await lenient.send('POST', '/plain')).body).toEqual(secret);
    expect(log.lines().join()).toContain('the successes it documents are 201');
  });

  it('checks a success the route doesn’t list against its default', async () => {
    const engine = new FakeEngine();
    const Problem = z.object({ title: z.string() });
    await using app = new Application(engine)
      .get('/fits', { responses: { 201: Id, default: Id } }, () => ({
        id: 'o1',
        secret: 1,
      }))
      .get(
        '/wrong',
        { responses: { 201: Id, default: Problem } },
        (): unknown => ({ id: 'o1' }),
      )
      .get('/described', { responses: { 201: Id, default: {} } }, () => 'any')
      .get('/alone', { responses: { default: Problem } }, () => 'any')
      .get('/error', { responses: { 201: Id, default: Problem } }, () =>
        reply(409, 'any'),
      );
    await app.start();
    expect((await engine.send('GET', '/fits')).body).toEqual({ id: 'o1' });
    await expect(engine.send('GET', '/wrong')).rejects.toThrow(/title/);
    for (const path of ['/described', '/alone', '/error']) {
      expect((await engine.send('GET', path)).body, path).toBe('any');
    }
  });

  it('sends a success checked against the default with its content type', async () => {
    const engine = new FakeEngine();
    const text = { schema: z.string(), contentType: 'application/json' };
    const custom = { schema: Id, contentType: 'application/vnd.id+json' };
    await using app = new Application(engine)
      .get('/text', { responses: { 201: Id, default: text } }, () => 'x')
      .get('/custom', { responses: { 201: Id, default: custom } }, () => ({
        id: 'o1',
      }))
      .get('/error', { responses: { 201: Id, default: custom } }, () =>
        reply(409, { why: 1 }),
      );
    await app.start();
    const typeOf = async (path: string) =>
      (await engine.send('GET', path)).headers['content-type'];
    expect(await typeOf('/text')).toMatch(/^application\/json/);
    expect((await engine.send('GET', '/text')).body).toBe('x');
    expect(await typeOf('/custom')).toMatch(/^application\/vnd\.id\+json/);
    expect(await typeOf('/error')).toMatch(/^application\/json/);
  });

  it('gives bytes and streams the type of a default only when it has no schema', async () => {
    const engine = new FakeEngine();
    const contentType = 'application/pdf';
    const checked = { 201: Id, default: { schema: Id, contentType } };
    const described = { 201: Id, default: { contentType } };
    const own = { 200: { schema: Id, contentType } };
    const bytes = () => new Uint8Array([1]);
    const stream = () => new Blob(['x']).stream();
    await using app = new Application(engine)
      .get('/checked/bytes', { responses: checked }, bytes)
      .get('/checked/stream', { responses: checked }, stream)
      .get('/described/bytes', { responses: described }, bytes)
      .get('/described/stream', { responses: described }, stream)
      .get('/own/bytes', { responses: own }, bytes)
      .get('/own/stream', { responses: own }, stream);
    await app.start();
    const types: Record<string, unknown> = {};
    for (const path of ['/checked', '/described', '/own']) {
      for (const kind of ['bytes', 'stream']) {
        const { headers } = await engine.send('GET', `${path}/${kind}`);
        types[`${path}/${kind}`] = headers['content-type'];
      }
    }
    expect(types).toEqual({
      '/checked/bytes': 'application/octet-stream',
      '/checked/stream': 'application/octet-stream',
      '/described/bytes': contentType,
      '/described/stream': contentType,
      '/own/bytes': contentType,
      '/own/stream': contentType,
    });
  });

  it('leaves other undocumented statuses alone', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/errors', { responses: { 404: {} } }, () => 'any')
      .get('/none', { responses: { 201: Id } }, () => undefined)
      .get('/empty', { responses: { 201: Id } }, () => reply(204))
      .get('/bytes', { responses: { 201: Id } }, () => new Uint8Array([1]))
      .get('/moved', { responses: { 201: Id } }, () => reply(303, 'gone'))
      .get('/taken', { responses: { 201: Id } }, () => reply(409, { why: 1 }))
      .group('/group', { responses: { 200: Id } }, (group) =>
        group.get('/', { responses: { 201: Id } }, (): unknown => ({
          id: 'o1',
        })),
      );
    await app.start();
    const statuses = [];
    for (const path of [
      '/errors',
      '/none',
      '/empty',
      '/bytes',
      '/moved',
      '/taken',
      '/group',
    ]) {
      statuses.push((await engine.send('GET', path)).status);
    }
    expect(statuses).toEqual([200, 204, 204, 200, 303, 409, 200]);
  });

  it('uses the schema of a described response and the group’s responses', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).group(
      '/admin',
      {
        responses: { 200: { description: 'OK', schema: z.array(z.string()) } },
      },
      (admin) => admin.get('/tags', () => [1, 2]),
    );
    await app.start();
    await expect(engine.send('GET', '/admin/tags')).rejects.toThrow(
      /\/admin\/tags sent 200/,
    );
  });

  it('skips empty, binary and undocumented bodies, and the 404', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .get('/empty', { responses: { 200: Order } }, () => reply(200))
      .get('/binary', { responses: { 200: Order } }, () => new Uint8Array([1]))
      .get('/none', () => ({ id: 1 }));
    await app.start();
    expect((await engine.send('GET', '/empty')).status).toBe(200);
    expect((await engine.send('GET', '/binary')).status).toBe(200);
    expect((await engine.send('GET', '/none')).body).toEqual({ id: 1 });
    expect((await engine.send('GET', '/missing')).status).toBe(404);
  });

  it('checks what an exception handler returns, but not Problem Details', async () => {
    class NotFound extends Error {}
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .exception(NotFound, () => reply(404, { reason: 42 }))
      .get(
        '/gone',
        { responses: { 404: z.object({ reason: z.string() }) } },
        () => {
          throw new NotFound();
        },
      )
      .get(
        '/problem',
        { responses: { 404: z.object({ reason: z.string() }) } },
        () => {
          throw new HttpError(404);
        },
      );
    await app.start();
    await expect(engine.send('GET', '/gone')).rejects.toThrow(/sent 404/);
    expect((await engine.send('GET', '/problem')).status).toBe(404);
  });

  it('reports a mismatch in what an exception handler returns, not the first error', async () => {
    const engine = new FakeEngine();
    const outcomes: ResponseInfo[] = [];
    await using app = new Application(engine, { onResponseMismatch: 'throw' })
      .exception(HttpError, (error) => reply(error.status, { reason: 42 }))
      .onResponse((_call, info) => {
        outcomes.push(info);
      })
      .get(
        '/gone',
        { responses: { 404: z.object({ reason: z.string() }) } },
        () => {
          throw new HttpError(404);
        },
      );
    await app.start();
    await expect(engine.send('GET', '/gone')).rejects.toThrow(
      ResponseValidationError,
    );
    expect(outcomes[0]?.error).toBeInstanceOf(ResponseValidationError);
  });

  it('lets an exception handler answer a mismatch', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .exception(ResponseValidationError, () => reply(503, 'mismatch'))
      .get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      status: 503,
      body: 'mismatch',
    });
  });

  it('logs a mismatch and sends the body, with warn', async () => {
    const engine = new FakeEngine();
    const log = testLogger();
    await using app = new Application(engine, {
      onResponseMismatch: 'warn',
      log,
    }).get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({ id: 1 });
    expect(log.lines('warn')).toEqual([
      expect.stringMatching(
        /^warn: GET \/ sent 200, which doesn't match its schema/,
      ),
    ]);
  });

  it('sends what the schema returns, so unknown fields are dropped', async () => {
    const engine = new FakeEngine();
    const User = z.object({ id: z.string(), name: z.string() });
    const seen: unknown[] = [];
    await using app = new Application(engine, { onResponseMismatch: 'warn' })
      .intercept(async (call, next) => {
        const value = await next.handle(call);
        seen.push(value);
        return value;
      })
      .get('/me', { responses: { 200: User } }, () => ({
        id: 'u1',
        name: 'Ada',
        passwordHash: 'x',
      }))
      .get('/new', { responses: { 201: User } }, () =>
        reply(201, { id: 'u2', name: 'Lin', token: 't' }, { location: '/u2' }),
      );
    await app.start();

    expect((await engine.send('GET', '/me')).body).toEqual({
      id: 'u1',
      name: 'Ada',
    });
    expect(seen).toEqual([{ id: 'u1', name: 'Ada' }]);
    expect(await engine.send('GET', '/new')).toMatchObject({
      status: 201,
      headers: { location: '/u2' },
      body: { id: 'u2', name: 'Lin' },
    });
  });

  it.each(['warn', 'throw'] as const)(
    'sends the same body whatever a mismatch does: %s',
    async (responses) => {
      const engine = new FakeEngine();
      const Price = z.object({
        amount: z.number().transform((cents) => cents / 100),
        currency: z.string().default('NGN'),
      });
      await using app = new Application(engine, {
        onResponseMismatch: responses,
      }).get('/', { responses: { 200: Price } }, () => ({
        amount: 1250,
        cost: 900,
      }));
      await app.start();
      expect((await engine.send('GET', '/')).body).toEqual({
        amount: 12.5,
        currency: 'NGN',
      });
    },
  );

  it('keeps unknown fields a loose schema lets through', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get(
      '/',
      { responses: { 200: z.looseObject({ id: z.string() }) } },
      () => ({ id: 'o1', note: 'kept' }),
    );
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({
      id: 'o1',
      note: 'kept',
    });
  });

  it('lets interceptors see a mismatch as the handler’s error', async () => {
    const engine = new FakeEngine();
    const seen: unknown[] = [];
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    })
      .intercept(async (call, next) => {
        try {
          return await next.handle(call);
        } catch (error) {
          seen.push(error);
          return reply(502, 'rolled back');
        }
      })
      .get('/', { responses: { 200: Order } }, (): unknown => ({ id: 1 }));
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      status: 502,
      body: 'rolled back',
    });
    expect(seen).toEqual([expect.any(ResponseValidationError)]);
  });

  it('skips a value returned after the handler responded itself', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get(
      '/',
      { responses: { 200: Order } },
      inject([TestResponseKey], (response): unknown => {
        response.sent = true;
        response.body = 'sent';
        return { id: 1 };
      }),
    );
    await app.start();
    expect((await engine.send('GET', '/')).body).toBe('sent');
  });

  it('logs, rather than fails, a body that can’t be checked, with warn', async () => {
    const throwing: StandardSchema = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: () => {
          throw new Error('schema broke');
        },
      },
    };
    const engine = new FakeEngine();
    const log = testLogger();
    await using app = new Application(engine, {
      onResponseMismatch: 'warn',
      log,
    })
      .get('/big', { responses: { 200: Order } }, (): unknown => ({ id: 1n }))
      .get('/schema', { responses: { 200: throwing } }, () => ({ id: 'o1' }));
    await app.start();
    // JSON can't hold it, so it can't be sent either.
    await expect(engine.send('GET', '/big')).rejects.toThrow('BigInt');
    expect((await engine.send('GET', '/schema')).body).toEqual({ id: 'o1' });
    expect(log.lines('warn')).toEqual([
      'warn: GET /big sent 200; its body could not be checked',
      'warn: GET /schema sent 200; its body could not be checked',
    ]);
  });

  it('fails the request when a body can’t be checked, with throw', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get('/big', { responses: { 200: Order } }, (): unknown => ({ id: 1n }));
    await app.start();
    await expect(engine.send('GET', '/big')).rejects.toThrow(TypeError);
  });
});
