import { describe, expect, it } from 'vitest';
import {
  Application,
  ApplicationError,
  HttpError,
  Token,
  reply,
  type ResponseInfo,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

class NotFoundError extends Error {}

describe('onResponse', () => {
  it('sees the status sent and how long it took', async () => {
    const engine = new FakeEngine();
    const seen: ResponseInfo[] = [];
    await using app = new Application(engine)
      .onResponse((_call, info) => {
        seen.push(info);
      })
      .get('/', () => reply(201, 'made'));
    await app.start();

    await engine.send('GET', '/');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.status).toBe(201);
    expect(seen[0]).not.toHaveProperty('error');
    expect(seen[0]?.duration).toBeGreaterThanOrEqual(0);
  });

  it('sees the response an exception handler made, and the error', async () => {
    const engine = new FakeEngine();
    const seen: ResponseInfo[] = [];
    const error = new NotFoundError('gone');
    await using app = new Application(engine)
      .onResponse((_call, info) => {
        seen.push(info);
      })
      .exception(NotFoundError, () => reply(404, 'mapped'))
      .get('/', () => {
        throw error;
      });
    await app.start();

    await engine.send('GET', '/');
    expect(seen[0]).toMatchObject({ status: 404, error });
  });

  it('runs for unmatched requests, with the 404', async () => {
    const engine = new FakeEngine();
    const seen: ResponseInfo[] = [];
    await using app = new Application(engine).onResponse((_call, info) => {
      seen.push(info);
    });
    await app.start();

    await engine.send('GET', '/missing');
    expect(seen[0]?.status).toBe(404);
    expect(seen[0]?.error).toBeInstanceOf(HttpError);
  });

  it('has no status for an error left to the engine', async () => {
    const engine = new FakeEngine();
    const seen: ResponseInfo[] = [];
    await using app = new Application(engine)
      .onResponse((_call, info) => {
        seen.push(info);
      })
      .get('/', () => {
        throw new Error('boom');
      });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('boom');
    expect(seen[0]?.status).toBeUndefined();
    expect(seen[0]?.error).toEqual(new Error('boom'));
  });

  it('runs in the order added, with the request scope still open', async () => {
    const engine = new FakeEngine();
    const Id = new Token<string>('Id');
    const order: string[] = [];
    await using app = new Application(engine)
      .onResponse((call) => {
        order.push(`first ${call.scope.get(Id)}`);
      })
      .onResponse(() => {
        order.push('second');
      })
      .intercept((call, next) => {
        call.scope.value(Id, 'r1');
        return next.handle(call);
      })
      .get('/', () => 'ok');
    app.container.factory(Id, () => 'none', { lifetime: 'scoped' });
    await app.start();

    await engine.send('GET', '/');
    expect(order).toEqual(['first r1', 'second']);
  });

  it('sends hook errors to the engine after the others ran', async () => {
    const engine = new FakeEngine();
    let second = false;
    await using app = new Application(engine)
      .onResponse(() => {
        throw new Error('hook');
      })
      .onResponse(() => {
        second = true;
      })
      .get('/', () => 'ok');
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('hook');
    expect(second).toBe(true);
  });

  it("reports both a hook's error and the request's own", async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .onResponse(() => {
        throw new Error('hook');
      })
      .get('/', () => {
        throw new Error('boom');
      });
    await app.start();

    const failure = await engine.send('GET', '/').catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([
      new Error('boom'),
      new Error('hook'),
    ]);
  });

  it('is refused once the app started', async () => {
    await using app = new Application(new FakeEngine());
    await app.start();
    expect(() => app.onResponse(() => undefined)).toThrow(ApplicationError);
  });
});
