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
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

function recordingLog(): Logger & { readonly warnings: string[] } {
  const warnings: string[] = [];
  const ignore = (): void => undefined;
  return {
    warnings,
    debug: ignore,
    info: ignore,
    error: ignore,
    warn: (message: string) => warnings.push(message),
  };
}

describe('Response validation', () => {
  it('is off by default', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', () => ({ id: 1 }), {
      responses: { 200: Order },
    });
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({ id: 1 });
  });

  it('refuses an unknown mode', () => {
    expect(
      () =>
        new Application(new FakeEngine(), {
          validateResponses: 'test' as 'off',
        }),
    ).toThrow(ApplicationError);
  });

  it('fails the request when the body does not match, with throw', async () => {
    const engine = new FakeEngine();
    const outcomes: ResponseInfo[] = [];
    await using app = new Application(engine, { validateResponses: 'throw' })
      .onResponse((_call, info) => {
        outcomes.push(info);
      })
      .get('/orders/:id', () => ({ id: 7, placedAt: 'yesterday' }), {
        responses: { 200: Order },
      });
    await app.start();

    const error: unknown = await engine
      .send('GET', '/orders/7')
      .catch((e: unknown) => e);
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
    expect(outcomes[0]?.error).toBe(error);
  });

  it('checks the body as JSON, so a Date passes as an ISO string', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      validateResponses: 'throw',
    }).get('/', () => ({ id: 'o1', placedAt: new Date(0) }), {
      responses: { 200: Order },
    });
    await app.start();
    const { status, body } = await engine.send('GET', '/');
    expect(status).toBe(200);
    // Sent as returned: the check doesn't change the body.
    expect(body).toEqual({ id: 'o1', placedAt: new Date(0) });
  });

  it('checks against the status the response is sent with', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, { validateResponses: 'throw' })
      .post('/created', () => reply(201, { id: 'o1' }), {
        responses: { 200: z.string(), 201: z.object({ id: z.string() }) },
      })
      .post('/wrong', () => reply(201, 'o1'), {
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
      ResponseValidationError,
    );
    expect((await engine.send('POST', '/undocumented')).status).toBe(202);
    await expect(engine.send('POST', '/status')).rejects.toThrow(/sent 201/);
  });

  it('uses the schema of a described response and the group’s responses', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      validateResponses: 'throw',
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
    await using app = new Application(engine, { validateResponses: 'throw' })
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
    await using app = new Application(engine, { validateResponses: 'throw' })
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

  it('lets an exception handler answer a mismatch', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, { validateResponses: 'throw' })
      .exception(ResponseValidationError, 500)
      .get('/', () => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    expect((await engine.send('GET', '/')).status).toBe(500);
  });

  it('logs a mismatch and sends the body, with warn', async () => {
    const engine = new FakeEngine();
    const log = recordingLog();
    await using app = new Application(engine, {
      validateResponses: 'warn',
      log,
    }).get('/', () => ({ id: 1 }), { responses: { 200: Order } });
    await app.start();
    expect((await engine.send('GET', '/')).body).toEqual({ id: 1 });
    expect(log.warnings).toEqual([
      expect.stringMatching(/^GET \/ sent 200, which doesn't match its schema/),
    ]);
  });
});
