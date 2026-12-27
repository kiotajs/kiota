import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { PassThrough, Readable } from 'node:stream';
import { setTimeout } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { HttpError, reply } from '@kiotajs/core';
import { testClient } from '@kiotajs/testing';
import { make } from './make.js';

describe('Streams on Express', () => {
  it('streams a file, and answers a missing one as an error', async () => {
    const file = import.meta.filename;
    const app = make()
      .app.get('/file', () =>
        reply(200, createReadStream(file), { 'content-type': 'text/plain' }),
      )
      .get('/bytes', () => createReadStream(file))
      .get('/missing', () => createReadStream(`${file}.missing`));
    await using client = await testClient(app);
    const sent = await client.get('/file');
    expect(sent.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await sent.text()).toContain('streams a file');
    expect((await client.get('/bytes')).headers.get('content-type')).toBe(
      'application/octet-stream',
    );
    expect((await client.get('/missing')).status).toBe(500);
  });

  it('sends a Blob with its type and length', async () => {
    const app = make().app.get(
      '/',
      () => new Blob(['a,b'], { type: 'text/csv' }),
    );
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(response.headers.get('content-type')).toMatch(/^text\/csv/);
    expect(response.headers.get('content-length')).toBe('3');
    expect(await response.text()).toBe('a,b');
  });

  it('sends a stream an interceptor piped into another', async () => {
    const app = make()
      .app.intercept(async (call, next) => {
        const body = await (next.handle(call) as Promise<Readable>);
        return body.pipe(new PassThrough());
      })
      .get('/', () => Readable.from(['a', 'b']));
    await using client = await testClient(app);
    expect(await (await client.get('/')).text()).toBe('ab');
  });

  it('waits for a slow reader', async () => {
    const chunk = 'x'.repeat(100_000);
    const app = make().app.get('/', () =>
      Readable.from(Array.from({ length: 50 }, () => chunk)),
    );
    await using client = await testClient(app);
    const response = await client.get('/');
    await setTimeout(50);
    expect((await response.text()).length).toBe(5_000_000);
  });

  it('cuts the response when a stream fails halfway, and logs it', async () => {
    const { app, log } = make();
    app.get('/', () =>
      Readable.from(
        (async function* () {
          yield 'first';
          await setTimeout(20);
          throw new Error('disk gone');
        })(),
      ),
    );
    await using client = await testClient(app);
    await expect(
      client.get('/').then((response) => response.text()),
    ).rejects.toThrow();
    expect(log.lines('error')).toEqual([
      'error: A request failed after its response began',
    ]);
  });

  it('answers a stream that fails first without its status and headers', async () => {
    const app = make().app.get('/', () =>
      reply(202, createReadStream(`${import.meta.filename}.missing`), {
        'cache-control': 'public, max-age=31536000',
        'content-disposition': 'attachment',
      }),
    );
    await using client = await testClient(app);
    const { status, headers } = await client.get('/');
    expect(status).toBe(500);
    expect(headers.get('content-type')).toMatch(/problem\+json/);
    expect(headers.has('cache-control')).toBe(false);
    expect(headers.has('content-disposition')).toBe(false);
  });

  it('survives a file that fails to open with nobody reading it', async () => {
    const missing = () => createReadStream(`${import.meta.filename}.missing`);
    const app = make()
      .app.get('/', missing)
      .get(
        '/slow',
        {
          interceptors: [
            async (call, next) => {
              const value = await next.handle(call);
              await setTimeout(30);
              return value;
            },
          ],
        },
        missing,
      );
    await using client = await testClient(app);
    // Vitest fails the run on an uncaught error.
    await client.request('/', { method: 'HEAD' });
    expect((await client.get('/slow')).status).toBe(500);
    expect((await client.get('/')).status).toBe(500);
  });

  it('destroys a stream, before the scope, when the client goes away', async () => {
    const stream = new Readable({
      read() {
        // Sends one chunk, then nothing.
      },
    });
    stream.push('first');
    const app = make().app.get('/', () => stream);
    await using client = await testClient(app);
    const gone = new AbortController();
    const response = await client.get('/', { signal: gone.signal });
    const closed = once(stream, 'close');
    gone.abort();
    await closed;
    expect(response.status).toBe(200);
    expect(stream.destroyed).toBe(true);
  });

  it("closes another library's stream for a HEAD request", async () => {
    const source = createReadStream(import.meta.filename);
    // What readable-stream's look like: not an instance of Node's Readable.
    const foreign = {
      pipe: () => undefined,
      on: source.on.bind(source),
      destroy: () => source.destroy(),
      [Symbol.asyncIterator]: () => source[Symbol.asyncIterator](),
    };
    const closed = once(source, 'close');
    const app = make().app.get('/', () => foreign);
    await using client = await testClient(app);
    await client.request('/', { method: 'HEAD' });
    await closed;
    expect(source.destroyed).toBe(true);
  });

  it('closes a stream an interceptor answered over', async () => {
    const file = createReadStream(import.meta.filename);
    const web = new ReadableStream({
      cancel: () => {
        cancelled = true;
      },
    });
    let cancelled = false;
    const app = make()
      .app.intercept(async (call, next) => {
        await next.handle(call);
        throw new HttpError(403);
      })
      .get('/file', () => file)
      .get('/web', () => reply(200, web));
    await using client = await testClient(app);
    expect((await client.get('/file')).status).toBe(403);
    expect((await client.get('/web')).status).toBe(403);
    expect(file.destroyed).toBe(true);
    expect(cancelled).toBe(true);
  });
});
