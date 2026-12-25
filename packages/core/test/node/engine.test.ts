import { Agent, createServer, request as send } from 'node:http';
import { once } from 'node:events';
import { Duplex, Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { testClient, testLogger } from '@kiotajs/testing';
import { inject, Application, HttpError } from '../../src/index.js';
import {
  NodeResponseKey,
  NodeEngine,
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
            if (late) await new Promise((resolve) => setTimeout(resolve, 20));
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
