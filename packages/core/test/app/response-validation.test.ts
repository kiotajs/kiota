import { describe, expect, it } from 'vitest';
import { z } from 'zod';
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
  it('is off by default', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/',
      (): unknown => ({ id: 1 }),
      {
        responses: { 200: Order },
      },
    );
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({ id: 1 });
  });

  it('refuses an unknown mode', () => {
    expect(
      () =>
        new Application(new FakeEngine(), {
          responses: 'test' as 'off',
        }),
    ).toThrow(ApplicationError);
  });

  it('fails the request when the body does not match, with throw', async () => {
    const engine = new FakeEngine();
    const outcomes: ResponseInfo[] = [];
    await using app = new Application(engine, {
      responses: 'throw',
    })
      .onResponse((_call, info) => {
        outcomes.push(info);
      })
      .get('/orders/:id', (): unknown => ({ id: 7, placedAt: 'yesterday' }), {
        responses: { 200: Order },
      });
    await app.start();

    const { status, headers, body } = await engine.send('GET', '/orders/7');
    const error = outcomes[0]?.error;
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
    // Answered with what didn't match, so a failing test shows why.
    expect(status).toBe(500);
    expect(headers['content-type']).toBe('application/problem+json');
    expect(body).toEqual({
      type: 'about:blank',
      title: 'Response does not match its schema',
      status: 500,
      detail: failure.message,
      route: 'GET /orders/:id',
      errors: [
        { message: expect.any(String) as unknown, path: ['id'] },
        { message: expect.any(String) as unknown, path: ['placedAt'] },
      ],
    });
    expect(outcomes[0]?.status).toBe(500);
  });

  it('logs a mismatch it answers, with throw', async () => {
    const engine = new FakeEngine();
    const errors: unknown[] = [];
    const ignore = (): void => undefined;
    await using app = new Application(engine, {
      responses: 'throw',
      log: {
        trace: ignore,
        debug: ignore,
        info: ignore,
        warn: ignore,
        error: (...args: unknown[]) => errors.push(args),
      },
    }).get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    expect((await engine.send('GET', '/')).status).toBe(500);
    expect(errors).toEqual([
      ['A request failed:', expect.any(ResponseValidationError)],
    ]);
  });

  it('leaves a mismatch to its own handler, not a catch-all', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
    })
      .exception(Error, 500)
      .get('/', (): unknown => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    const { status, body } = await engine.send('GET', '/');
    expect(status).toBe(500);
    expect(body).toMatchObject({
      detail: expect.stringMatching(/^GET \/ sent 200/) as unknown,
    });
  });

  it('checks the body as JSON, so a Date passes as an ISO string', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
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
      responses: 'throw',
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
    expect(await engine.send('POST', '/wrong')).toMatchObject({
      status: 500,
      body: {
        detail: expect.stringMatching(/^POST \/wrong sent 201/) as unknown,
      },
    });
    expect((await engine.send('POST', '/undocumented')).status).toBe(202);
    expect((await engine.send('POST', '/status')).body).toMatchObject({
      detail: expect.stringMatching(/sent 201/) as unknown,
    });
  });

  it('uses the schema of a described response and the group’s responses', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
    }).group(
      '/admin',
      {
        responses: { 200: { description: 'OK', schema: z.array(z.string()) } },
      },
      (admin) => admin.get('/tags', () => [1, 2]),
    );
    await app.start();
    expect((await engine.send('GET', '/admin/tags')).body).toMatchObject({
      detail: expect.stringMatching(/\/admin\/tags sent 200/) as unknown,
    });
  });

  it('skips empty, binary and undocumented bodies, and the 404', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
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
      responses: 'throw',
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
    expect(await engine.send('GET', '/gone')).toMatchObject({
      status: 500,
      body: { detail: expect.stringMatching(/sent 404/) as unknown },
    });
    expect((await engine.send('GET', '/problem')).status).toBe(404);
  });

  it('logs and reports a mismatch in what an exception handler returns', async () => {
    const engine = new FakeEngine();
    const errors: unknown[] = [];
    const outcomes: ResponseInfo[] = [];
    const ignore = (): void => undefined;
    await using app = new Application(engine, {
      responses: 'throw',
      log: {
        trace: ignore,
        debug: ignore,
        info: ignore,
        warn: ignore,
        error: (...args: unknown[]) => errors.push(args[1]),
      },
    })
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
    expect((await engine.send('GET', '/gone')).status).toBe(500);
    expect(errors).toEqual([expect.any(ResponseValidationError)]);
    expect(outcomes[0]?.error).toBeInstanceOf(ResponseValidationError);
  });

  it('lets an exception handler answer a mismatch', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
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
      responses: 'warn',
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
    await using app = new Application(engine, { responses: 'warn' })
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

  it('drops unlisted fields without checking, with strip', async () => {
    const engine = new FakeEngine();
    const log = recordingLog();
    const User = z.object({ id: z.string(), name: z.string() });
    await using app = new Application(engine, {
      responses: 'strip',
      log,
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
      )
      // Wrong types aren't checked: only trimmed.
      .get('/wrong', (): unknown => ({ id: 7, extra: true }), {
        responses: { 200: User },
      });
    await app.start();

    expect((await engine.send('GET', '/me')).body).toEqual({
      id: 'u1',
      name: 'Ada',
    });
    expect(await engine.send('GET', '/new')).toMatchObject({
      status: 201,
      headers: { location: '/u2' },
      body: { id: 'u2', name: 'Lin' },
    });
    expect(await engine.send('GET', '/wrong')).toMatchObject({
      status: 200,
      body: { id: 7 },
    });
    expect(log.warnings).toEqual([]);
  });

  it("strips by the app's toJsonSchema for a schema without JSON Schema", async () => {
    const engine = new FakeEngine();
    const log = recordingLog();
    const bare: StandardSchema<{ id: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) => ({ value: value as { id: string } }),
      },
    };
    const seen: string[] = [];
    await using app = new Application(engine, {
      responses: 'strip',
      log,
      toJsonSchema: (schema, io) => {
        seen.push(io);
        return schema === bare
          ? { type: 'object', properties: { id: { type: 'string' } } }
          : undefined;
      },
    }).get('/', (): unknown => ({ id: 'a', secret: 1 }), {
      responses: { 200: bare },
    });
    await app.start();

    expect((await engine.send('GET', '/')).body).toEqual({ id: 'a' });
    expect(seen).toEqual(['input']);
    expect(log.warnings).toEqual([]);
    expect(app.toJsonSchema).toBeTypeOf('function');
  });

  it('refuses a toJsonSchema that is not a function', () => {
    expect(
      () =>
        new Application(new FakeEngine(), {
          toJsonSchema: 'zod' as never,
        }),
    ).toThrow(ApplicationError);
  });

  it('checks as warn does a schema without JSON Schema, with strip', async () => {
    const engine = new FakeEngine();
    const log = recordingLog();
    const bare: StandardSchema<{ id: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) =>
          typeof (value as { id?: unknown }).id === 'string'
            ? { value: { id: (value as { id: string }).id } }
            : { issues: [{ message: 'no id' }] },
      },
    };
    await using app = new Application(engine, {
      responses: 'strip',
      log,
    }).get('/', (): unknown => ({ id: 'a', more: 1 }), {
      responses: { 200: bare },
    });
    await app.start();
    // Reported as the app starts, before any request.
    expect(log.warnings).toHaveLength(1);

    expect((await engine.send('GET', '/')).body).toEqual({ id: 'a' });
    await engine.send('GET', '/');
    expect(log.warnings).toEqual([
      expect.stringMatching(/^GET \/ 200: its schema has no JSON Schema/),
    ]);
  });

  it('keeps unknown fields a loose schema lets through', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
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
      responses: 'throw',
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
      responses: 'throw',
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
      responses: 'warn',
      log,
    })
      .get('/big', (): unknown => ({ id: 1n }), { responses: { 200: Order } })
      .get('/schema', () => ({ id: 'o1' }), { responses: { 200: throwing } });
    await app.start();
    expect((await engine.send('GET', '/big')).body).toEqual({ id: 1n });
    expect((await engine.send('GET', '/schema')).body).toEqual({ id: 'o1' });
    expect(log.warnings).toEqual([
      'GET /big sent 200; its body could not be checked:',
      'GET /schema sent 200; its body could not be checked:',
    ]);
  });

  it('fails the request when a body can’t be checked, with throw', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      responses: 'throw',
    }).get('/big', (): unknown => ({ id: 1n }), { responses: { 200: Order } });
    await app.start();
    await expect(engine.send('GET', '/big')).rejects.toThrow(TypeError);
  });
});
