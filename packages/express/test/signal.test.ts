import { describe, expect, it } from 'vitest';
import { Application, addressUrl } from '@kiotajs/core';
import { testLogger } from '@kiotajs/testing';
import { ExpressEngine } from '../src/index.js';

/** A promise and the function that resolves it with a value. */
function gate<T = void>(): { promise: Promise<T>; open: (value: T) => void } {
  let open: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('call.signal on Express', () => {
  it('aborts when the client goes away, and the reason ends the request quietly', async () => {
    const log = testLogger();
    const entered = gate();
    const ended = gate<string>();
    const app = new Application(new ExpressEngine(), { log }).get(
      '/slow',
      async ({ signal }) => {
        entered.open();
        try {
          // Work that takes the signal, as fetch or a database driver does.
          await new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(signal.reason as Error);
            });
          });
        } finally {
          ended.open(
            `${String(signal.aborted)} ${(signal.reason as Error).name}`,
          );
        }
      },
    );
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    try {
      const client = new AbortController();
      const request = fetch(`${addressUrl(address)}/slow`, {
        signal: client.signal,
      }).catch(() => undefined);
      await entered.promise;
      client.abort();
      expect(await ended.promise).toBe('true AbortError');
      await request;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(log.lines('error')).toEqual([]);
    } finally {
      await app.stop({ timeout: 1000 });
    }
  });

  it('does not abort once the response is complete', async () => {
    const seen = gate<AbortSignal>();
    const app = new Application(new ExpressEngine()).get('/', ({ signal }) => {
      seen.open(signal);
      return 'ok';
    });
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    try {
      const response = await fetch(`${addressUrl(address)}/`);
      expect(await response.text()).toBe('ok');
      const signal = await seen.promise;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(signal.aborted).toBe(false);
    } finally {
      await app.stop();
    }
  });

  it('aborts the requests stop({ timeout }) closes', async () => {
    const entered = gate();
    const ended = gate<boolean>();
    const app = new Application(new ExpressEngine()).get(
      '/hang',
      ({ signal }) => {
        entered.open();
        signal.addEventListener('abort', () => {
          ended.open(signal.aborted);
        });
        return new Promise(() => undefined);
      },
    );
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    const request = fetch(`${addressUrl(address)}/hang`).catch(() => undefined);
    await entered.promise;
    await app.stop({ timeout: 20 });
    expect(await ended.promise).toBe(true);
    await request;
  });

  it('is aborted already when first read after the client left', async () => {
    const entered = gate();
    const read = gate<boolean>();
    let release: () => void = () => undefined;
    const later = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = new Application(new ExpressEngine()).get(
      '/late',
      async (call) => {
        entered.open();
        await later;
        read.open(call.signal.aborted);
        return 'late';
      },
    );
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    try {
      const client = new AbortController();
      const request = fetch(`${addressUrl(address)}/late`, {
        signal: client.signal,
      }).catch(() => undefined);
      await entered.promise;
      client.abort();
      await request;
      await new Promise((resolve) => setTimeout(resolve, 50));
      release();
      expect(await read.promise).toBe(true);
    } finally {
      await app.stop({ timeout: 1000 });
    }
  });
});
