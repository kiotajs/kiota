import {
  Agent,
  createServer,
  request as send,
  type IncomingMessage,
} from 'node:http';
import { once } from 'node:events';
import { connect } from 'node:net';
import { Duplex, Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { testClient, testLogger } from '@kiotajs/testing';
import {
  inject,
  Application,
  HttpError,
  respondsItself,
} from '../../src/index.js';
import {
  NodeResponseKey,
  NodeEngine,
  NodeExchange,
  NodeRequestKey,
  requestBody,
  ServerConnections,
  type NodeEngineOptions,
} from '../../src/node/index.js';

function make(options?: NodeEngineOptions) {
  const log = testLogger();
  const engine = new NodeEngine(options);
  return { engine, log, app: new Application(engine, { config: {}, log }) };
}

describe('NodeEngine', () => {
  it('checks the type of a body without making a Headers', async () => {
    const { app } = make();
    app.post('/echo', { body: (value) => value }, ({ input }) => input.body);
    const headers = vi.spyOn(NodeExchange.prototype, 'headers', 'get');
    await using client = await testClient(app);
    const response = await client.post('/echo', { json: { a: 1 } });
    expect(await response.json()).toEqual({ a: 1 });
    const init = { body: 'a', headers: { 'content-type': 'text/plain' } };
    expect((await client.post('/echo', init)).status).toBe(415);
    expect(headers).not.toHaveBeenCalled();
    headers.mockRestore();
  });

  it('ends the requests waiting on a connection that closes, and no others', async () => {
    const { app } = make();
    const ended: string[] = [];
    let arrived = 0;
    app
      .get('/:client', () => {
        arrived += 1;
        return respondsItself;
      })
      .onResponse(({ params }) => {
        ended.push(String(params.client));
      });
    const { port } = await app.start({ host: '127.0.0.1' });
    const clients = ['a', 'b'].map((name) => {
      const socket = connect(port, '127.0.0.1');
      // Without waiting for the answers.
      socket.write(
        `GET /${name} HTTP/1.1\r\nHost: localhost\r\n\r\n`.repeat(3),
      );
      return socket;
    });
    await vi.waitFor(() => {
      expect(arrived).toBe(6);
    });
    clients[0]?.destroy();
    await vi.waitFor(() => {
      expect(ended).toEqual(['a', 'a', 'a']);
    });
    clients[1]?.destroy();
    await vi.waitFor(() => {
      expect(ended).toEqual(['a', 'a', 'a', 'b', 'b', 'b']);
    });
    await app.stop();
  });

  it("hands handlers node:http's request and response", async () => {
    const { app } = make();
    app
      .get(
        '/ip',
        inject([NodeRequestKey], (request, { scope }) => {
          expectTypeOf(request.socket.remoteAddress).toEqualTypeOf<
            string | undefined
          >();
          return scope.get(NodeRequestKey) === request;
        }),
      )
      .get(
        '/own',
        inject([NodeResponseKey], (response) => {
          response.writeHead(202, { 'x-own': 'yes' }).end('own');
        }),
      );
    await using client = await testClient(app);
    expect(await (await client.get('/ip')).json()).toBe(true);
    const own = await client.get('/own');
    expect([own.status, own.headers.get('x-own')]).toEqual([202, 'yes']);
    expect(await own.text()).toBe('own');
  });

  it('listens with the server it is given, and shows it while it does', async () => {
    const { app, engine } = make({
      createServer: (listener) => createServer({ keepAlive: true }, listener),
    });
    let ready = false;
    app
      .onReady(() => {
        ready = engine.server?.listening === true;
      })
      .get('/', () => 'home');
    expect(engine.server).toBeUndefined();
    await app.start({ host: '127.0.0.1' });
    expect(ready).toBe(true);
    await app.stop();
    expect(engine.server).toBeUndefined();
  });

  it('starts once', async () => {
    const { app, engine } = make();
    await app.start({ host: '127.0.0.1' });
    const again = new Application(engine, { config: {}, log: testLogger() });
    await expect(again.start({ host: '127.0.0.1' })).rejects.toThrow(
      'The engine already started.',
    );
    await app.stop();
  });

  it('rejects when it cannot listen', async () => {
    const { app } = make();
    const { port } = await app.start({ host: '127.0.0.1' });
    const second = make();
    await expect(
      second.app.start({ host: '127.0.0.1', port }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await app.stop();
  });

  it('answers an error nothing answered with a 500, and logs it', async () => {
    const { app, log } = make();
    app
      .get('/broken', () => {
        throw new Error('secret');
      })
      .get('/busy', () => {
        throw Object.assign(new Error('Try later'), {
          status: 503,
          expose: true,
        });
      })
      .get('/refused', () => {
        throw new HttpError(403);
      });
    await using client = await testClient(app);
    const broken = await client.get('/broken');
    expect(broken.headers.get('content-type')).toBe(
      'application/problem+json; charset=utf-8',
    );
    expect(await broken.json()).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
    expect(await (await client.get('/busy')).json()).toMatchObject({
      status: 503,
      detail: 'Try later',
    });
    expect((await client.get('/refused')).status).toBe(403);
    expect(log.lines('error')).toHaveLength(2);
    expect(log.lines('error')[0]).toBe('error: A request failed');
  });

  it('cuts the request when it cannot send the error either, and logs both', async () => {
    const { app, log } = make();
    const failure = Object.assign(new Error('busy'), {
      status: 503,
      headers: { 'retry-after': '1\n2' },
    });
    app.get('/', () => {
      throw failure;
    });
    await using client = await testClient(app);
    await expect(client.get('/')).rejects.toThrow();
    // The first two: Deno's `fetch` tries again when cut before an answer.
    expect(log.lines('error').slice(0, 2)).toEqual([
      'error: A request failed',
      'error: Answering a failed request failed',
    ]);
  });

  it('cuts a response whose stream fails halfway, and logs it', async () => {
    const { app, log } = make();
    app.get('/', () =>
      Readable.from(
        (function* () {
          yield 'half';
          throw new Error('disk gone');
        })(),
      ),
    );
    await using client = await testClient(app);
    const reading = client.get('/').then((response) => response.text());
    await expect(reading).rejects.toThrow();
    await vi.waitFor(() => {
      expect(log.lines('error')).toEqual([
        'error: A request failed after its response began',
      ]);
    });
  });

  it('answers a stream of objects with a 500', async () => {
    const { app } = make();
    app.get('/', () => Readable.from([{ a: 1 }]));
    await using client = await testClient(app);
    expect((await client.get('/')).status).toBe(500);
  });

  it('logs an error that comes after the whole response, and leaves that be', async () => {
    const { app, log } = make();
    app
      .get('/', () => 'sent')
      .onResponse(() => {
        throw new Error('hook failed');
      });
    await using client = await testClient(app);
    expect(await (await client.get('/')).text()).toBe('sent');
    await vi.waitFor(() => {
      expect(log.lines('error')).toEqual([
        'error: An error came after the response was sent',
      ]);
    });
  });

  it("keeps the client's address for what runs after it left", async () => {
    const { app } = make();
    const seen: unknown[] = [];
    app
      .get('/', ({ signal }) => once(signal, 'abort'))
      .onResponse(({ client }) => seen.push(client.address));
    const { port } = await app.start({ host: '127.0.0.1' });
    try {
      const request = send({ port, host: '127.0.0.1' });
      request.on('error', () => undefined);
      request.on('socket', (socket) => {
        socket.on('connect', () => {
          void setTimeout(20).then(() => socket.destroy());
        });
      });
      request.end();
      await vi.waitFor(() => {
        expect(seen).toEqual(['127.0.0.1']);
      });
    } finally {
      await app.stop();
    }
  });

  it('keeps the connection usable after refusing a large body', async () => {
    const { app } = make();
    app
      .post('/', { bodyLimit: 10 }, ({ readBody }) => readBody((body) => body))
      .get('/', () => 'next');
    const { port } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const sockets = new Set<unknown>();
    const ask = async (method: string, body?: string): Promise<string> => {
      const request = send({
        port,
        host: '127.0.0.1',
        method,
        agent,
        headers: { 'content-type': 'application/json' },
      });
      request.on('socket', (socket) => sockets.add(socket));
      request.end(body);
      const [response] = (await once(request, 'response')) as [Readable];
      return text(response);
    };
    try {
      expect(await ask('POST', `["${'x'.repeat(500_000)}"]`)).toMatch(/413/);
      expect(await ask('GET')).toBe('next');
      expect(sockets.size).toBe(1);
    } finally {
      agent.destroy();
      await app.stop();
    }
  });
});

describe('The parts of an engine on node:http', () => {
  it('read a body that turned out empty, and that something else read', async () => {
    const read: unknown[] = [];
    const server = createServer((request, response) => {
      request.on('data', () => undefined);
      request.on('end', () => {
        void (async () => {
          for (const late of [false, true]) {
            if (late) await setTimeout(20);
            const chunks = requestBody(request)?.bytes;
            read.push(chunks && (await text(Readable.from(chunks))));
          }
        })()
          .catch((error: unknown) => read.push(error))
          .finally(() => response.end());
      });
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const { port } = server.address() as { port: number };
    const request = send({ port, host: '127.0.0.1', method: 'POST' });
    request.setHeader('transfer-encoding', 'chunked');
    const [response] = (await once(request.end(), 'response')) as [Readable];
    await text(response);
    server.close();
    expect(read).toEqual(['', '']);
  });

  /** Send `body` to a server that reads it with `read`, and give what that resolves to. */
  async function readWith<T>(
    body: Buffer,
    read: (request: IncomingMessage) => Promise<T>,
  ): Promise<T> {
    let settle: ((reading: Promise<T>) => void) | undefined;
    const result = new Promise<T>((resolve) => (settle = resolve));
    const server = createServer((request, response) => {
      const reading = read(request);
      settle?.(reading);
      const end = (): unknown => response.end();
      reading.then(end, end);
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const { port } = server.address() as { port: number };
    const request = send({ port, host: '127.0.0.1', method: 'POST' });
    request.on('error', () => undefined);
    request.end(body);
    try {
      return await result;
    } finally {
      request.destroy();
      server.closeAllConnections();
      server.close();
    }
  }

  const large = Buffer.alloc(3_000_000, 'abcdefg');

  it('read a body no faster than its reader takes it, and whole', async () => {
    let waiting = 0;
    const got = await readWith(large, async (request) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      let seen = 0;
      request.on('data', (chunk: Buffer) => (seen += chunk.length));
      for await (const chunk of requestBody(request)?.bytes ?? []) {
        chunks.push(chunk);
        size += chunk.length;
        if (chunks.length % 10 === 1) await setTimeout(5);
        waiting = Math.max(waiting, seen - size);
      }
      return Buffer.concat(chunks);
    });
    expect(got.equals(large)).toBe(true);
    expect(waiting).toBeLessThan(500_000);
  });

  it('read a body that something paused before', async () => {
    const got = await readWith(Buffer.from('hello'), async (request) => {
      request.pause();
      return text(Readable.from(requestBody(request)?.bytes ?? []));
    });
    expect(got).toBe('hello');
  });

  it('leave the rest of a body unread when its reader stops', async () => {
    const paused = await readWith(large, async (request) => {
      for await (const chunk of requestBody(request)?.bytes ?? []) {
        expect(chunk.length).toBeGreaterThan(0);
        break;
      }
      return [request.isPaused(), request.destroyed, request.readableEnded];
    });
    expect(paused).toEqual([true, false, false]);
  });

  it('fail to read a body whose client leaves', async () => {
    const reading = readWith(large, async (request) => {
      for await (const chunk of requestBody(request)?.bytes ?? []) {
        if (chunk.length > 0) request.socket.destroy();
      }
    });
    await expect(reading).rejects.toThrow();
  });

  // Bun and Deno don't take one.
  it.skipIf('Bun' in globalThis || 'Deno' in globalThis)(
    'let a request finish on a socket that counts no bytes',
    async () => {
      let answer: (() => void) | undefined;
      const server = createServer((request, response) => {
        connections.track(request, response);
        answer = () => response.end('done');
      });
      const connections = new ServerConnections(server);
      await once(server.listen(0, '127.0.0.1'), 'listening');
      let received = '';
      const socket = new Duplex({
        read: () => undefined,
        write: (chunk: Buffer, _encoding, done) => {
          received += chunk.toString();
          done();
        },
      });
      server.emit('connection', socket);
      socket.push('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
      await vi.waitFor(() => {
        expect(answer).toBeDefined();
      });
      const stopped = connections.stop(1000);
      answer?.();
      await stopped;
      expect(received).toContain('done');
    },
  );
});
