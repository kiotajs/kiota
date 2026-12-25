import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createReadStream, type ReadStream } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable, Transform } from 'node:stream';
import { text } from 'node:stream/consumers';
import { createGunzip, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  inject,
  Application,
  reply,
  type ApplicationOptions,
} from '@kiotajs/core';
import { testClient, testLogger } from '@kiotajs/testing';
import { FastifyReplyKey, FastifyEngine } from '../src/index.js';

/** An app on Fastify that logs to `log`, not to the console. */
function make(options?: ApplicationOptions) {
  const log = testLogger();
  const app = new Application(new FastifyEngine(), {
    config: {},
    log,
    ...options,
  });
  return { app, log };
}

const json = { 'content-type': 'application/json' };

describe('Request bodies on Fastify', () => {
  it('reads a body only when asked, so after the interceptors', async () => {
    const { app } = make({ bodyLimit: 1_000 });
    app
      .post('/closed', { interceptors: [() => reply(401)] }, ({ readBody }) =>
        readBody((body) => body),
      )
      .post('/open', ({ readBody }) => readBody((body) => body))
      .post('/raw', async ({ readRawBody }) => (await readRawBody()).length);
    await using client = await testClient(app);
    const large = JSON.stringify({ text: 'x'.repeat(300_000) });

    const post = async (path: string, body: string) => {
      const response = await client.post(path, { body, headers: json });
      await response.text();
      return response.status;
    };
    expect(await post('/closed', large)).toBe(401);
    expect(await post('/open', large)).toBe(413);
    expect(await post('/raw', large)).toBe(413);
    expect(await post('/missing', large)).toBe(404);
    expect(await post('/open', '{"a":1}')).toBe(200);
  });

  it('keeps the connection usable after refusing a large body', async () => {
    const { app } = make({ bodyLimit: 10 });
    app
      .post('/', ({ readBody }) => readBody((body) => body))
      .get('/', () => 'next');
    const { port } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const send = (method: string, body?: string) =>
      new Promise<string>((resolve, reject) => {
        const request = httpRequest(
          { port, host: '127.0.0.1', method, agent, headers: json },
          (response) => {
            text(response).then((read) => {
              resolve(`${String(response.statusCode)} ${read}`);
            }, reject);
          },
        );
        request.on('error', reject).end(body);
      });
    try {
      expect(await send('POST', `"${'x'.repeat(500_000)}"`)).toMatch(/^413 /);
      expect(await send('GET')).toBe('200 next');
    } finally {
      agent.destroy();
      await app.stop();
    }
  });

  it('says what is wrong with a body it cannot parse', async () => {
    const { app } = make();
    app.post('/', ({ readBody }) => readBody((body) => body ?? 'none'));
    await using client = await testClient(app);
    const post = async (
      body: RequestInit['body'],
      headers: Record<string, string> = json,
    ) => {
      const response = await client.post('/', { body: body ?? null, headers });
      const problem = await response.json<{ detail?: string }>();
      return [response.status, problem.detail];
    };

    expect(await post('{"a":')).toEqual([400, expect.stringMatching(/JSON/)]);
    expect(await post('{"__proto__":{"a":1}}')).toEqual([
      400,
      expect.stringMatching(/JSON/),
    ]);
    expect(await post('7')).toEqual([
      400,
      'The JSON body must be an object or an array.',
    ]);
    expect(await post('a=1', { 'content-type': 'text/plain' })).toEqual([
      415,
      'The request body must be JSON, with a JSON content type.',
    ]);
    expect(await post('a', { 'content-type': 'nonsense' })).toEqual([
      415,
      'The request body must be JSON, with a JSON content type.',
    ]);
    expect(
      await post(gzipSync('{"a":1}'), { ...json, 'content-encoding': 'gzip' }),
    ).toEqual([415, 'The request body must not be encoded, as gzip.']);
  });

  it('reads what a content type parser of yours gives, and its errors through the app', async () => {
    const { app } = make();
    const { fastify } = app.engine;
    fastify.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_request, body, done) => {
        if (body === 'bad') {
          done(Object.assign(new Error('Bad form'), { statusCode: 422 }));
        } else {
          done(null, Object.fromEntries(new URLSearchParams(String(body))));
        }
      },
    );
    // Replaces Fastify's own, and so the engine's.
    fastify.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );
    app
      .post('/', ({ readBody }) => readBody((body) => body))
      .post('/raw', async ({ readRawBody }) =>
        new TextDecoder().decode(await readRawBody()),
      );
    await using client = await testClient(app);
    const form = { 'content-type': 'application/x-www-form-urlencoded' };

    const read = await client.post('/', { body: 'a=1', headers: form });
    expect(await read.json()).toEqual({ a: '1' });
    const bad = await client.post('/', { body: 'bad', headers: form });
    expect(bad.status).toBe(422);
    expect(bad.headers.get('content-type')).toMatch(/problem\+json/);
    // The parser took the bytes of the one, and left a Buffer of the other.
    const taken = await client.post('/raw', { body: 'a=1', headers: form });
    expect(taken.status).toBe(500);
    const kept = await client.post('/raw', { body: '{ }', headers: json });
    expect(await kept.text()).toBe('{ }');
  });

  it('gives the bytes as they arrived, of any type, read before or after', async () => {
    const { app } = make();
    app
      .post('/', async ({ readRawBody }) => {
        const bytes = await readRawBody();
        return `${String(Buffer.isBuffer(bytes))} ${new TextDecoder().decode(bytes)}`;
      })
      .post('/malformed', async ({ readBody, readRawBody }) => {
        const failure = await readBody((body) => body).catch(() => 'failed');
        return [failure, new TextDecoder().decode(await readRawBody())];
      });
    await using client = await testClient(app);
    const image = { 'content-type': 'image/png' };
    const sent = await client.post('/', { body: ' x ', headers: image });
    expect(await sent.text()).toBe('true  x ');
    expect(await (await client.post('/')).text()).toBe('true ');
    const malformed = await client.post('/malformed', {
      body: '{"a"',
      headers: json,
    });
    expect(await malformed.json()).toEqual(['failed', '{"a"']);
  });

  it('reads the body a preParsing hook decoded', async () => {
    const { app } = make();
    app.engine.fastify.addHook(
      'preParsing',
      (request, _reply, payload, done) => {
        const gzip = request.headers['content-encoding'] === 'gzip';
        // Paused, as @fastify/compress leaves it.
        done(null, gzip ? payload.pipe(createGunzip().pause()) : payload);
      },
    );
    app
      .post('/', ({ readBody }) => readBody((body) => body))
      .post('/raw', async ({ readRawBody }) => (await readRawBody()).length);
    await using client = await testClient(app);
    const headers = { ...json, 'content-encoding': 'gzip' };
    const body = gzipSync('{"a":1}');

    const read = await client.post('/', { body, headers });
    expect(await read.json()).toEqual({ a: 1 });
    // The bytes that arrived went to the hook: say so, not others.
    expect((await client.post('/raw', { body, headers })).status).toBe(500);
  });
});

describe('Request bodies the client gets wrong', () => {
  it('reads JSON in UTF-8 only', async () => {
    const { app } = make();
    app.post('/', ({ readBody }) => readBody((body) => body));
    await using client = await testClient(app);
    const post = (body: Uint8Array, charset: string) =>
      client.post('/', {
        body: new Uint8Array(body),
        headers: { 'content-type': `application/json; charset=${charset}` },
      });
    const text = '{"name":"José"}';

    const wide = await post(Buffer.from(text, 'utf16le'), 'utf-16le');
    expect(wide.status).toBe(415);
    const quoted = await post(Buffer.from(text), '"UTF-8"');
    expect(await quoted.json()).toEqual({ name: 'José' });
    const latin = await post(Buffer.from(text, 'latin1'), 'iso-8859-1');
    expect(latin.status).toBe(415);
    expect(await latin.json()).toMatchObject({
      detail: 'The request body must be in UTF-8, not iso-8859-1.',
    });
  });

  it('leaves a content type it cannot read to the app, after the hooks', async () => {
    const { app } = make();
    const hooks: string[] = [];
    app.engine.fastify.addHook('preHandler', (request, _reply, done) => {
      hooks.push(request.url);
      done();
    });
    app
      .post('/none', () => 'ok')
      .post('/raw', async ({ readRawBody }) =>
        new TextDecoder().decode(await readRawBody()),
      )
      .post('/json', ({ readBody }) => readBody((body) => body));
    await using client = await testClient(app);
    for (const type of ['', 'foo']) {
      const headers = { 'content-type': type };
      const none = await client.post('/none', { headers });
      expect([none.status, await none.text()]).toEqual([200, 'ok']);
      const raw = await client.post('/raw', { body: 'abc', headers });
      expect(await raw.text()).toBe('abc');
      expect((await client.post('/json', { body: '{}', headers })).status).toBe(
        415,
      );
    }
    expect(hooks).toHaveLength(6);
  });

  it('ends a request whose client left before or while its body is read', async () => {
    const { app, log } = make();
    app.engine.fastify.addHook('preParsing', (request, _reply, body, done) => {
      const gzip = request.headers['content-encoding'] === 'gzip';
      done(null, gzip ? body.pipe(createGunzip()) : body);
    });
    const ended: string[] = [];
    let arrived = 0;
    app
      .post('/before', async ({ readBody, signal }) => {
        arrived += 1;
        await new Promise((resolve) => {
          signal.addEventListener('abort', resolve);
        });
        await new Promise((resolve) => setTimeout(resolve, 10));
        return readBody((body) => body);
      })
      .post('/while', ({ readBody }) => {
        arrived += 1;
        return readBody((body) => body);
      })
      .onResponse(({ path }) => {
        ended.push(path);
      });
    const { port } = await app.start({ host: '127.0.0.1' });
    try {
      for (const path of ['/before', '/while']) {
        for (const encoding of ['identity', 'gzip']) {
          const before = arrived;
          const request = httpRequest({
            port,
            host: '127.0.0.1',
            method: 'POST',
            path,
            headers: {
              ...json,
              'content-length': 1_000,
              'content-encoding': encoding,
            },
          });
          request.on('error', () => undefined);
          request.write(encoding === 'gzip' ? gzipSync('{"a":1}') : '{"a":');
          await vi.waitFor(() => {
            expect(arrived).toBe(before + 1);
          });
          await new Promise((resolve) => setTimeout(resolve, 10));
          request.destroy();
        }
      }
      await vi.waitFor(() => {
        expect(ended.sort()).toEqual([
          '/before',
          '/before',
          '/while',
          '/while',
        ]);
      });
      expect(log.lines('error')).toEqual([]);
    } finally {
      await app.stop();
    }
  });
});

describe('Bodies a preParsing hook decodes', () => {
  /** An app that decodes gzip bodies with a stream of the plainest kind. */
  function decoding(options?: ApplicationOptions) {
    const made = make(options);
    made.app.engine.fastify.addHook(
      'preParsing',
      (request, _reply, payload, done) => {
        const gzip = request.headers['content-encoding'] === 'gzip';
        done(null, gzip ? payload.pipe(createGunzip()) : payload);
      },
    );
    return made;
  }
  const headers = { ...json, 'content-encoding': 'gzip' };

  it('answers a malformed one when it is read, and not before', async () => {
    const { app } = decoding();
    const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
    app
      .post('/unread', async () => {
        await pause();
        return 'ok';
      })
      .post('/read', async ({ readBody }) => {
        await pause();
        return readBody((body) => body);
      });
    await using client = await testClient(app);
    const post = (path: string) =>
      client.post(path, { body: 'not gzipped', headers });
    expect((await post('/unread')).status).toBe(200);
    const read = await post('/read');
    expect(read.status).toBe(400);
    expect(await read.json()).toMatchObject({
      detail: 'The request body could not be read.',
    });
  });

  it('keeps the connection usable when it is not read to its end', async () => {
    const { app } = decoding({ bodyLimit: 1_000 });
    app
      .post('/refused', { interceptors: [() => reply(401)] }, () => 'never')
      .post('/large', ({ readBody }) => readBody((body) => body))
      .get('/', () => 'next');
    const { port } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const sockets = new Set<unknown>();
    // Random bytes, so that they stay large compressed.
    const body = gzipSync(randomBytes(2_000_000));
    const send = (method: string, path: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const request = httpRequest(
          { port, host: '127.0.0.1', method, path, agent, headers },
          (response) => {
            response.resume().on('end', () => {
              resolve(response.statusCode);
            });
          },
        );
        request.on('socket', (socket) => sockets.add(socket));
        request.on('error', reject).end(method === 'POST' ? body : undefined);
      });
    try {
      expect(await send('POST', '/refused')).toBe(401);
      expect(await send('GET', '/')).toBe(200);
      expect(await send('POST', '/large')).toBe(413);
      expect(await send('GET', '/')).toBe(200);
      expect(sockets.size).toBe(1);
      const at = performance.now();
      await app.stop({ timeout: 2_000 });
      expect(performance.now() - at).toBeLessThan(1_000);
    } finally {
      agent.destroy();
      await app.stop({ timeout: 100 });
    }
  });
});

describe('Streams on Fastify', () => {
  let folder = '';
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'kiota-fastify-'));
    await writeFile(join(folder, 'large.txt'), 'x'.repeat(1_000_000));
  });
  afterAll(() => rm(folder, { recursive: true }));

  it('streams a file, and answers a missing one as an error', async () => {
    const { app, log } = make();
    app
      .exception(Error, (error) =>
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? reply(404, 'No such file')
          : undefined,
      )
      .get('/:name', ({ params }) =>
        reply(200, createReadStream(join(folder, params.name)), {
          'content-type': 'text/plain',
          'cache-control': 'max-age=60',
        }),
      );
    await using client = await testClient(app);

    const response = await client.get('/large.txt');
    expect(response.headers.get('content-type')).toBe('text/plain');
    expect(await response.text()).toHaveLength(1_000_000);
    const missing = await client.get('/missing.txt');
    expect(missing.status).toBe(500);
    expect(missing.headers.has('cache-control')).toBe(false);
    expect(log.lines('error')).toHaveLength(1);
  });

  it('sends a Blob with its type and length', async () => {
    const { app } = make();
    app.get('/', () => new Blob(['hello'], { type: 'text/csv' }));
    await using client = await testClient(app);
    for (const method of ['GET', 'HEAD']) {
      const response = await client.request('/', { method });
      expect(response.headers.get('content-type')).toBe('text/csv');
      expect(response.headers.get('content-length')).toBe('5');
      expect(await response.text()).toBe(method === 'GET' ? 'hello' : '');
    }
  });

  it('sends streams and text through onSend hooks', async () => {
    const { app } = make();
    app.engine.fastify.addHook(
      'onSend',
      (_request, _reply, payload: string | Readable, done) => {
        const upper = new Transform({
          transform(chunk: Buffer, _encoding, next) {
            next(null, chunk.toString().toUpperCase());
          },
        });
        const isText = typeof payload === 'string';
        done(null, isText ? payload.toUpperCase() : payload.pipe(upper));
      },
    );
    app
      .get('/text', () => 'text')
      .get('/stream', () => Readable.from(['str', 'eam']));
    await using client = await testClient(app);
    expect(await (await client.get('/text')).text()).toBe('TEXT');
    expect(await (await client.get('/stream')).text()).toBe('STREAM');
  });

  it('cuts the response when a stream fails halfway, and logs it once', async () => {
    const { app, log } = make();
    const failure = new Error('disk gone');
    app
      .get('/fails', () =>
        Readable.from(
          (async function* () {
            yield 'half';
            await new Promise((resolve) => setTimeout(resolve, 20));
            throw failure;
          })(),
        ),
      )
      // Not text or bytes: writing it would end the process.
      .get('/objects', () => Readable.from(['first', { a: 1 }]));
    await using client = await testClient(app);
    const read = (path: string) =>
      client.get(path).then((response) => response.text());

    await expect(read('/fails')).rejects.toThrow();
    await vi.waitFor(() => {
      expect(log.entries.filter(({ level }) => level === 'error')).toEqual([
        {
          level: 'error',
          message: 'A request failed after its response began',
          fields: { err: failure },
        },
      ]);
    });
    await read('/objects').catch(() => undefined);
    await vi.waitFor(() => {
      expect(log.lines('error')).toHaveLength(2);
    });
  });

  it('cuts the response when a stream fails behind a slow onSend hook, and logs it once', async () => {
    const { app, log } = make();
    app.engine.fastify.addHook('onSend', async (_request, _reply, payload) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return payload;
    });
    app.get('/', () => {
      const stream = new PassThrough();
      stream.write('first');
      setTimeout(() => {
        stream.destroy(new Error('gone'));
      }, 5);
      return stream;
    });
    await using client = await testClient(app);
    const read = client.get('/').then((response) => response.text());
    await expect(read).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(log.lines('error')).toEqual([
      'error: A request failed after its response began',
    ]);
  });

  it('closes the stream, and ends the request quietly, when the client goes away', async () => {
    const { app, log } = make();
    const stream = new PassThrough();
    let ended = 0;
    app
      .get('/', () => stream)
      .get('/waiting', () => new Readable({ read: () => undefined }))
      .onResponse(() => {
        ended += 1;
      });
    await using client = await testClient(app);
    stream.write('first');
    const controller = new AbortController();
    const response = await client.get('/', { signal: controller.signal });
    controller.abort();
    await response.text().catch(() => undefined);
    await vi.waitFor(() => {
      expect([stream.destroyed, ended]).toEqual([true, 1]);
    });

    const waiting = new AbortController();
    const request = client.get('/waiting', { signal: waiting.signal });
    setTimeout(() => {
      waiting.abort();
    }, 30);
    await request.catch(() => undefined);
    await vi.waitFor(() => {
      expect(ended).toBe(2);
    });
    expect(log.lines('error')).toEqual([]);
  });

  it('closes a stream it does not send', async () => {
    const { app } = make();
    const opened: ReadStream[] = [];
    const open = () => {
      const file = createReadStream(join(folder, 'large.txt'));
      opened.push(file);
      return file;
    };
    app
      .get('/head', open)
      .get('/header', () => reply(200, open(), { 'x-bad': 'a\nb' }))
      .get(
        '/sent',
        inject([FastifyReplyKey], (response) => {
          response.send('sent');
          return open();
        }),
      );
    await using client = await testClient(app);
    await client.request('/head', { method: 'HEAD' });
    await client.get('/header');
    await client.get('/sent');
    await vi.waitFor(() => {
      expect(opened.map(({ closed }) => closed)).toEqual([true, true, true]);
    });
  });
});
