import { describe, expect, it } from 'vitest';
import { Application } from '../../src/index.js';
import { TestEngine, testCall, testLogger } from '@kiotajs/testing';
import type { ResponseInfo } from '../../src/index.js';

/** Resolves once `signal` aborts (at once if it has). */
const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => {
      resolve();
    });
  });

/** A promise and the function that resolves it. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('call.signal', () => {
  it('follows the client, and is the same signal each time it is read', async () => {
    const engine = new TestEngine();
    const entered = gate();
    let same = false;
    await using app = new Application(engine).get('/slow', async (call) => {
      same = call.signal === call.signal;
      entered.open();
      await aborted(call.signal);
      return { reason: (call.signal.reason as Error).name };
    });
    await app.start();
    const client = new AbortController();
    const pending = engine.get('/slow', { signal: client.signal });
    await entered.promise;
    client.abort(new DOMException('gone', 'AbortError'));
    expect((await pending).body).toEqual({ reason: 'AbortError' });
    expect(same).toBe(true);
  });

  it('never aborts without a client signal, or on an engine without signal()', async () => {
    class Without extends TestEngine {}
    Object.defineProperty(Without.prototype, 'signal', { value: undefined });
    for (const engine of [new TestEngine(), new Without()]) {
      await using app = new Application(engine).get('/', ({ signal }) => ({
        aborted: signal.aborted,
        isSignal: signal instanceof AbortSignal,
      }));
      await app.start();
      expect((await engine.get('/')).body).toEqual({
        aborted: false,
        isSignal: true,
      });
    }
  });

  it('ends quietly when the handler fails with the signal’s reason', async () => {
    const engine = new TestEngine();
    const log = testLogger();
    const infos: ResponseInfo[] = [];
    await using app = new Application(engine, { log })
      .get('/slow', async ({ signal }) => {
        await aborted(signal);
        signal.throwIfAborted();
      })
      .onResponse((_call, info) => {
        infos.push(info);
      });
    await app.start();
    const client = new AbortController();
    const pending = engine.get('/slow', { signal: client.signal });
    client.abort();
    // Not left to the engine: the call resolves, with nothing sent.
    expect((await pending).sent).toBe(false);
    expect(log.lines('error')).toEqual([]);
    expect(infos).toHaveLength(1);
    expect(infos[0]?.status).toBeUndefined();
    expect(infos[0]?.error).toBe(client.signal.reason);
  });

  it('does not log the reason as a failure when an exception handler answers it', async () => {
    const engine = new TestEngine();
    const log = testLogger();
    await using app = new Application(engine, { log })
      .exception(Error, 500)
      .get('/slow', async ({ signal }) => {
        await aborted(signal);
        throw signal.reason;
      });
    await app.start();
    const client = new AbortController();
    const pending = engine.get('/slow', { signal: client.signal });
    client.abort();
    expect((await pending).status).toBe(500);
    expect(log.lines('error')).toEqual([]);
  });

  it('still reports other errors after the client left', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).get(
      '/slow',
      async ({ signal }) => {
        await aborted(signal);
        throw new Error('a bug');
      },
    );
    await app.start();
    const client = new AbortController();
    const pending = engine.get('/slow', { signal: client.signal });
    client.abort();
    await expect(pending).rejects.toThrow('a bug');
  });
});

describe('testCall signal', () => {
  it('is the signal given, or one that never aborts', async () => {
    const client = new AbortController();
    await using given = testCall({ signal: client.signal });
    await using plain = testCall();
    expect(given.signal).toBe(client.signal);
    expect(plain.signal.aborted).toBe(false);
  });
});
