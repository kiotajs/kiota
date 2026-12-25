import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testLogger } from '@kiotajs/testing';
import {
  Application,
  ApplicationError,
  HttpError,
  ResponseValidationError,
  reply,
  type Logger,
  type ResponseInfo,
  type StandardSchema,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

function recordingLog(): Logger & { readonly warnings: string[] } {
  const warnings: string[] = [];
  const ignore = (): void => undefined;
  return {
    warnings,
    trace: ignore,
    debug: ignore,
    info: ignore,
    error: ignore,
    warn: (message: string) => warnings.push(message),
  };
}

describe('Response validation', () => {
  it('refuses a mismatch by default', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/',
      (): unknown => ({ id: 1 }),
      {
        responses: { 200: Order },
      },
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

  it('checks what an interceptor sends in place of the handler’s value', async () => {
    const engine = new FakeEngine();
    const User = z.object({ id: z.string() });
    const responses = { 200: User, 203: z.object({ tag: z.string() }) };
    await using app = new Application(engine)
      .get('/cached', () => ({ id: 'u1' }), {
        responses,
        interceptors: [() => ({ id: 'u2', passwordHash: 'x' })],
      })
      .get('/changed', () => ({ id: 'u1' }), {
        responses,
        interceptors: [
          async (call, next) => {
            const user = (await next.handle(call)) as object;
            return { ...user, id: 7 };
          },
        ],
      })
      .get('/status', () => ({ id: 'u1' }), {
        responses,
        interceptors: [
          async (call, next) => reply(203, await next.handle(call)),
        ],
      });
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
      .get('/', () => ({ amount: 1250 }), { responses: { 200: Price } });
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
      .get('/csv', () => 'a,b', { responses: csv })
      .get('/own', () => reply(200, 'a;b', { 'Content-Type': 'text/x' }), {
        responses: csv,
      })
      .get(
        '/call',
        (call) => {
          call.setHeader('content-type', 'text/y');
          return 'a';
        },
        { responses: csv },
      )
      .get('/blob', () => new Blob(['x'], { type: 'text/z' }), {
        responses: csv,
      })
      .get('/gone', () => reply(404, { reason: 'x' }), { responses })
      .get('/taken', () => reply(409, { reason: 'x' }), { responses })
      .get('/text', () => reply(400, 'no'), {
        responses: { 400: z.string() },
      })
      .get('/string', () => 'on', {
        responses: {
          200: { schema: z.string(), contentType: 'application/json' },
        },
      })
      .get('/empty', () => undefined, { responses: { 204: csv[200] } });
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
      .get('/orders/:id', (): unknown => ({ id: 7, placedAt: 'yesterday' }), {
        responses: { 200: Order },
      });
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
      .get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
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
        message: 'A request failed:',
        data: [expect.any(ResponseValidationError)],
      },
    ]);
  });

  it('checks the body as JSON, so a Date passes as an ISO string', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get('/', () => ({ id: 'o1', placedAt: new Date(0) }), {
      responses: { 200: Order },
    });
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
      .post('/created', () => reply(201, { id: 'o1' }), {
        responses: { 200: z.string(), 201: z.object({ id: z.string() }) },
      })
      .post('/wrong', (): unknown => reply(201, 'o1'), {
        responses: { 201: z.object({ id: z.string() }) },
      })
      .post('/undocumented', () => reply(202, 'anything'), {
        responses: { 201: z.object({ id: z.string() }) },
      })
      .post(
        '/status',
        ({ response }) => {
          response.status = 201;
          return 'o1';
        },
        { responses: { 201: z.object({ id: z.string() }) } },
      );
    await app.start();
    expect((await engine.send('POST', '/created')).status).toBe(201);
    await expect(engine.send('POST', '/wrong')).rejects.toThrow(
      /^POST \/wrong sent 201/,
    );
    expect((await engine.send('POST', '/undocumented')).status).toBe(202);
    await expect(engine.send('POST', '/status')).rejects.toThrow(/sent 201/);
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
      .get('/empty', () => reply(200), { responses: { 200: Order } })
      .get('/binary', () => new Uint8Array([1]), {
        responses: { 200: Order },
      })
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
        () => {
          throw new NotFound();
        },
        { responses: { 404: z.object({ reason: z.string() }) } },
      )
      .get(
        '/problem',
        () => {
          throw new HttpError(404);
        },
        { responses: { 404: z.object({ reason: z.string() }) } },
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
        () => {
          throw new HttpError(404);
        },
        { responses: { 404: z.object({ reason: z.string() }) } },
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
      .get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      status: 503,
      body: 'mismatch',
    });
  });

  it('logs a mismatch and sends the body, with warn', async () => {
    const engine = new FakeEngine();
    const log = recordingLog();
    await using app = new Application(engine, {
      onResponseMismatch: 'warn',
      log,
    }).get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({ id: 1 });
    expect(log.warnings).toEqual([
      expect.stringMatching(/^GET \/ sent 200, which doesn't match its schema/),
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
      .get('/me', () => ({ id: 'u1', name: 'Ada', passwordHash: 'x' }), {
        responses: { 200: User },
      })
      .get(
        '/new',
        () =>
          reply(
            201,
            { id: 'u2', name: 'Lin', token: 't' },
            { location: '/u2' },
          ),
        { responses: { 201: User } },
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
      }).get('/', () => ({ amount: 1250, cost: 900 }), {
        responses: { 200: Price },
      });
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
    }).get('/', () => ({ id: 'o1', note: 'kept' }), {
      responses: { 200: z.looseObject({ id: z.string() }) },
    });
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
      .get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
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
      ({ response }): unknown => {
        response.sent = true;
        response.body = 'sent';
        return { id: 1 };
      },
      { responses: { 200: Order } },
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
    const log = recordingLog();
    await using app = new Application(engine, {
      onResponseMismatch: 'warn',
      log,
    })
      .get('/big', (): unknown => ({ id: 1n }), { responses: { 200: Order } })
      .get('/schema', () => ({ id: 'o1' }), { responses: { 200: throwing } });
    await app.start();
    // JSON can't hold it, so it can't be sent either.
    await expect(engine.send('GET', '/big')).rejects.toThrow('BigInt');
    expect((await engine.send('GET', '/schema')).body).toEqual({ id: 'o1' });
    expect(log.warnings).toEqual([
      'GET /big sent 200; its body could not be checked:',
      'GET /schema sent 200; its body could not be checked:',
    ]);
  });

  it('fails the request when a body can’t be checked, with throw', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      onResponseMismatch: 'throw',
    }).get('/big', (): unknown => ({ id: 1n }), { responses: { 200: Order } });
    await app.start();
    await expect(engine.send('GET', '/big')).rejects.toThrow(TypeError);
  });
});
