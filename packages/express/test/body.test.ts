import { createReadStream, existsSync } from 'node:fs';
import { once } from 'node:events';
import { Agent, request as send } from 'node:http';
import { connect } from 'node:net';
import { PassThrough, Readable } from 'node:stream';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { inject, Application, HttpError, reply } from '@kiotajs/core';
import { testClient, testLogger } from '@kiotajs/testing';
import {
  ExpressRequestKey,
  ExpressResponseKey,
  ExpressEngine,
  middleware,
} from '../src/index.js';

const large = { text: 'x'.repeat(200_000) };

describe('Request bodies on Express', () => {
  it('answers 401 for a large body an interceptor refuses, and 413 for one it reads', async () => {
    const statuses: (number | undefined)[] = [];
    const app = new Application(new ExpressEngine(), { bodyLimit: '100kb' })
      .post(
        '/closed',
        {
          interceptors: [
            () => {
              throw new HttpError(401);
            },
          ],
        },
        ({ readBody }) => readBody((body) => body),
      )
      .post('/open', ({ readBody }) => readBody((body) => body))
      .onResponse((_call, { status }) => statuses.push(status));
    await using client = await testClient(app);
    expect((await client.post('/closed', { json: large })).status).toBe(401);
    expect((await client.post('/open', { json: large })).status).toBe(413);
    // The connection still works after a body nobody read.
    expect((await client.post('/open', { json: { a: 1 } })).status).toBe(200);
    expect(statuses).toEqual([401, 413, 200]);
  });

  it('keeps the connection usable after middleware refuses half a body', async () => {
    const engine = new ExpressEngine();
    engine.express.use('/upload', (req, _res, next) => {
      const first = (): void => {
        req.off('data', first);
        req.pause();
        next(Object.assign(new Error('Too large'), { status: 413 }));
      };
      req.on('data', first);
    });
    const app = new Application(engine).get('/', () => 'home');
    await using client = await testClient(app);
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const status = (method: string, path: string, body?: string) =>
      new Promise((resolve, reject) => {
        send(`${client.url}${path}`, { method, agent }, (response) => {
          response.resume();
          response.once('end', () => {
            resolve(response.statusCode);
          });
        })
          .once('error', reject)
          .end(body);
      });
    try {
      expect(await status('POST', '/upload', 'x'.repeat(3_000_000))).toBe(413);
      expect(await status('GET', '/')).toBe(200);
    } finally {
      agent.destroy();
    }
  });

  it('uses what middleware of the app parsed', async () => {
    const engine = new ExpressEngine({
      express: express().use(express.json({ limit: '1mb' })),
    });
    const app = new Application(engine).post('/', ({ readBody }) =>
      readBody((body) => (body as typeof large).text.length),
    );
    await using client = await testClient(app);
    const response = await client.post('/', { json: large });
    expect(await response.json()).toBe(200_000);
  });

  it("answers middleware's errors through the app", async () => {
    const base = express().use(express.json());
    base.use('/denied', (_req, _res, next) => {
      next(new HttpError(403, 'No entry', { extensions: { code: 7 } }));
    });
    base.use('/broken', (_req, _res, next) => {
      next(new Error('secret'));
    });
    const seen: (number | undefined)[] = [];
    const app = new Application(new ExpressEngine({ express: base }), {
      log: testLogger(),
    })
      .intercept((call, next) => {
        call.setHeader('x-request-id', 'abc');
        return next.handle(call);
      })
      .post('/', () => 'never')
      .onResponse((_call, { status }) => seen.push(status));
    await using client = await testClient(app);

    const malformed = await client.post('/', {
      body: '{',
      headers: { 'content-type': 'application/json' },
    });
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get('x-request-id')).toBe('abc');
    const denied = await client.get('/denied');
    expect(await denied.json()).toMatchObject({ detail: 'No entry', code: 7 });
    const broken = await client.get('/broken');
    expect(broken.status).toBe(500);
    expect(await broken.text()).not.toContain('secret');
    // Nothing in the app answered the last one.
    expect(seen).toEqual([400, 403, undefined]);
  });
});

describe('Streams on Express', () => {
  it('streams a file, and answers a missing one as an error', async () => {
    const file = import.meta.filename;
    expect(existsSync(file)).toBe(true);
    const app = new Application(new ExpressEngine(), { log: testLogger() })
      .get('/file', () =>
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

  it('stops after a stream and another request on its connection', async () => {
    const app = new Application(new ExpressEngine())
      .get('/stream', () => Readable.from(['a', 'b']))
      .get('/', () => 'home');
    const client = await testClient(app);
    expect(await (await client.get('/stream')).text()).toBe('ab');
    expect(await (await client.get('/')).text()).toBe('home');
    await client.close();
  });

  it('sends a Blob with its type and length', async () => {
    const app = new Application(new ExpressEngine()).get(
      '/',
      () => new Blob(['a,b'], { type: 'text/csv' }),
    );
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(response.headers.get('content-type')).toMatch(/^text\/csv/);
    expect(response.headers.get('content-length')).toBe('3');
    expect(await response.text()).toBe('a,b');
  });

  it('cuts the response when a stream fails halfway, and logs it', async () => {
    const log = testLogger();
    const app = new Application(new ExpressEngine(), { log }).get('/', () =>
      Readable.from(
        (async function* () {
          yield 'first';
          await new Promise((resolve) => setTimeout(resolve, 20));
          throw new Error('disk gone');
        })(),
      ),
    );
    await using client = await testClient(app);
    await expect(
      client.get('/').then((response) => response.text()),
    ).rejects.toThrow();
    expect(log.entries.some(({ level }) => level === 'error')).toBe(true);
  });

  it('destroys a stream, before the scope, when the client goes away', async () => {
    const stream = new Readable({
      read() {
        // Sends one chunk, then nothing.
      },
    });
    stream.push('first');
    const app = new Application(new ExpressEngine()).get('/', () => stream);
    await using client = await testClient(app);
    const gone = new AbortController();
    const response = await client.get('/', { signal: gone.signal });
    const closed = once(stream, 'close');
    gone.abort();
    await closed;
    expect(response.status).toBe(200);
    expect(stream.destroyed).toBe(true);
  });

  it('survives a file that fails to open with nobody reading it', async () => {
    const missing = () => createReadStream(`${import.meta.filename}.missing`);
    const app = new Application(new ExpressEngine(), { log: testLogger() })
      .get('/', missing)
      .get(
        '/slow',
        {
          interceptors: [
            async (call, next) => {
              const value = await next.handle(call);
              await new Promise((resolve) => setTimeout(resolve, 30));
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

  it('answers a stream that fails first without its status and headers', async () => {
    const app = new Application(new ExpressEngine(), {
      log: testLogger(),
    }).get('/', () =>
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
    const app = new Application(new ExpressEngine()).get('/', () => foreign);
    await using client = await testClient(app);
    await client.request('/', { method: 'HEAD' });
    await closed;
    expect(source.destroyed).toBe(true);
  });

  it('waits for a slow reader', async () => {
    const chunk = 'x'.repeat(100_000);
    const app = new Application(new ExpressEngine()).get('/', () =>
      Readable.from(Array.from({ length: 50 }, () => chunk)),
    );
    await using client = await testClient(app);
    const response = await client.get('/');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await response.text()).length).toBe(5_000_000);
  });
});

describe('Requests and replies cut short on Express', () => {
  /** Read the first chunk of `request` and leave the rest. */
  const readSome = async (request: express.Request): Promise<void> => {
    await new Promise<void>((resolve) => {
      request.once('data', () => {
        request.pause();
        resolve();
      });
    });
  };

  it.each(['a middleware interceptor', 'the handler'])(
    'answers the next request after %s left part of an upload',
    async (where) => {
      const app = new Application(new ExpressEngine())
        .post(
          '/upload',
          where === 'the handler'
            ? {}
            : {
                interceptors: [
                  middleware(async (request, _response, next) => {
                    await readSome(request);
                    next(new HttpError(413));
                  }),
                ],
              },
          inject([ExpressRequestKey], async (request) => {
            await readSome(request);
            throw new HttpError(413);
          }),
        )
        .get('/next', () => 'answered');
      await using client = await testClient(app);
      const socket = connect(Number(new URL(client.url).port), '127.0.0.1');
      let got = '';
      const done = new Promise<void>((resolve) => {
        socket.on('data', (chunk) => {
          got += String(chunk);
          if (got.includes('answered')) resolve();
        });
      });
      const size = 2_000_000;
      socket.write(
        `POST /upload HTTP/1.1\r\nhost: a\r\ncontent-length: ${String(size)}\r\n\r\n`,
      );
      socket.write(Buffer.alloc(size, 'a'));
      socket.write('GET /next HTTP/1.1\r\nhost: a\r\n\r\n');
      await done;
      socket.destroy();
      expect(got).toContain('413');
    },
  );

  it('answers a reply it cannot send without its status and headers', async () => {
    const app = new Application(new ExpressEngine(), { log: testLogger() })
      .get(
        '/json',
        inject([ExpressResponseKey], (response) => {
          response.setHeader('x-kept', 'yes');
          return reply(
            201,
            { n: 1n },
            {
              'cache-control': 'public, max-age=60',
            },
          );
        }),
      )
      .get('/header', () =>
        reply(200, 'x', { 'set-cookie': 'a=1', 'x-bad': 'a\nb' }),
      );
    await using client = await testClient(app);
    const json = await client.get('/json');
    expect(json.status).toBe(500);
    expect(json.headers.get('cache-control')).toBeNull();
    expect(json.headers.get('x-kept')).toBe('yes');
    const header = await client.get('/header');
    expect(header.status).toBe(500);
    expect(header.headers.get('set-cookie')).toBeNull();
  });

  it('closes a stream an interceptor answered over', async () => {
    const file = createReadStream(import.meta.filename);
    const web = new ReadableStream({
      cancel: () => {
        cancelled = true;
      },
    });
    let cancelled = false;
    const app = new Application(new ExpressEngine())
      .intercept(async (call, next) => {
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

  it('sends a stream an interceptor piped into another', async () => {
    const app = new Application(new ExpressEngine())
      .intercept(async (call, next) => {
        const body = await (next.handle(call) as Promise<Readable>);
        return body.pipe(new PassThrough());
      })
      .get('/', () => Readable.from(['a', 'b']));
    await using client = await testClient(app);
    expect(await (await client.get('/')).text()).toBe('ab');
  });

  it('stops with a connection open that sent no request', async () => {
    const app = new Application(new ExpressEngine());
    const { port } = await app.start({ host: '127.0.0.1' });
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    await once(socket, 'connect');
    // Until the server has taken the connection.
    await fetch(`http://127.0.0.1:${String(port)}/`);
    // Bun leaves the connection open, but doesn't wait for it either.
    await app.stop();
    socket.destroy();
  });
});
