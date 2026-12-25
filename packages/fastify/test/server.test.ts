import { EventEmitter, once } from 'node:events';
import { Agent, get as httpGet } from 'node:http';
import { connect, type Socket } from 'node:net';
import { text } from 'node:stream/consumers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inject, Application } from '@kiotajs/core';
import { testLogger } from '@kiotajs/testing';
import {
  FastifyReplyKey,
  FastifyEngine,
  type FastifyEngineOptions,
} from '../src/index.js';

const apps: Application<FastifyEngine>[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const app of apps.splice(0)) await app.stop({ timeout: 100 });
});

function make(options?: FastifyEngineOptions): Application<FastifyEngine> {
  const app = new Application(new FastifyEngine(options), {
    config: {},
    log: testLogger(),
  });
  apps.push(app);
  return app;
}

function open(port: number): Socket {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  sockets.push(socket);
  return socket;
}

describe("Fastify's server", () => {
  it('listens on every interface by default, and on one address for localhost', async () => {
    const everywhere = await make().start();
    expect(['::', '0.0.0.0']).toContain(everywhere.host);
    const local = make().get('/', () => 'ok');
    const { host, url } = await local.start({ host: 'localhost' });
    expect(['::1', '127.0.0.1']).toContain(host);
    expect(local.engine.fastify.addresses()).toHaveLength(1);
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it("takes the server's options, and says https for an HTTPS one", async () => {
    const app = make({ https: {}, keepAliveTimeout: 65_000 });
    const { url } = await app.start({ host: '127.0.0.1' });
    expect(url).toMatch(/^https:/);
    expect(app.engine.fastify.server.keepAliveTimeout).toBe(65_000);
  });

  it('ends the requests queued on a connection when the client goes away', async () => {
    const events = new EventEmitter();
    const ended: string[] = [];
    const app = make()
      .get('/first', async () => {
        await once(events, 'finish');
        return 'late';
      })
      .get('/second', () => 'waits for the first')
      .get('/third', async ({ signal }) => {
        events.emit('third');
        await once(signal, 'abort');
        return 'late';
      })
      .onResponse(({ path }) => {
        ended.push(path);
        events.emit('ended');
      });
    const { port } = await app.start({ host: '127.0.0.1' });
    const socket = open(port);
    const third = once(events, 'third');
    for (const path of ['/first', '/second', '/third']) {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`);
    }
    await third;
    expect(ended).toEqual([]);
    socket.destroy();
    await vi.waitFor(() => {
      expect(ended.toSorted()).toEqual(['/second', '/third']);
    });
    events.emit('finish');
    await vi.waitFor(() => {
      expect(ended).toHaveLength(3);
    });
  });

  it('starts once', async () => {
    const { engine } = make();
    const app = {
      match: () => undefined,
      handle: () => Promise.resolve(),
      handleUnmatched: () => Promise.resolve(),
      fail: () => Promise.resolve(),
    };
    const options = { host: '127.0.0.1' };
    await engine.start(app, options);
    await expect(engine.start(app, options)).rejects.toThrow(/already started/);
    await engine.stop();
    await engine.stop();
  });

  it('closes its plugins when it cannot listen', async () => {
    const { port } = await make().start({ host: '127.0.0.1' });
    const app = make();
    const events: string[] = [];
    app.engine.fastify.addHook('onReady', () => {
      events.push('ready');
      return Promise.resolve();
    });
    app.engine.fastify.addHook('onClose', () => {
      events.push('closed');
      return Promise.resolve();
    });
    await expect(app.start({ port, host: '127.0.0.1' })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(events).toEqual(['ready', 'closed']);
  });

  it('stops without waiting for idle, unused or kept-alive connections, but for requests', async () => {
    const events = new EventEmitter();
    const closed: string[] = [];
    const app = make()
      .get('/fast', () => 'ok')
      .get('/slow', async () => {
        events.emit('begun');
        await once(events, 'finish');
        return 'done';
      })
      .get(
        '/begun',
        inject([FastifyReplyKey], (response) => {
          response.hijack();
          response.raw.write('a');
          void once(events, 'finish').then(() => response.raw.end('b'));
        }),
      );
    app.engine.fastify.addHook('onClose', () => {
      closed.push('plugin');
      return Promise.resolve();
    });
    app.onStopped(() => {
      closed.push('app');
    });
    const { port, url } = await app.start({ host: '127.0.0.1' });
    const unused = open(port);
    await once(unused, 'connect');
    const agent = new Agent({ keepAlive: true });
    const get = (path: string) =>
      new Promise<{ body: string; connection: string | undefined }>(
        (resolve, reject) => {
          httpGet(url + path, { agent }, (response) => {
            events.emit(path);
            const { connection } = response.headers;
            text(response).then((body) => {
              resolve({ body, connection });
            }, reject);
          }).on('error', reject);
        },
      );
    try {
      expect((await get('/fast')).connection).toBe('keep-alive');
      const begun = once(events, 'begun');
      const slow = get('/slow');
      await begun;
      const started = once(events, '/begun');
      const partial = get('/begun');
      await started;

      const at = performance.now();
      const stopped = app.stop({ timeout: Infinity });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(closed).toEqual([]);
      events.emit('finish');
      expect(await slow).toEqual({ body: 'done', connection: 'close' });
      expect((await partial).body).toBe('ab');
      await stopped;
      expect(performance.now() - at).toBeLessThan(1_000);
      expect(closed).toEqual(['plugin', 'app']);
    } finally {
      agent.destroy();
    }
  });

  it('answers a request that comes on an open connection while stopping', async () => {
    const events = new EventEmitter();
    const app = make()
      .get('/slow', async () => {
        events.emit('begun');
        await once(events, 'finish');
        return 'slow';
      })
      .get('/next', () => {
        events.emit('finish');
        return 'next';
      });
    const { port } = await app.start({ host: '127.0.0.1' });
    const socket = open(port);
    const read = text(socket);
    const begun = once(events, 'begun');
    socket.write('GET /slow HTTP/1.1\r\nHost: x\r\n\r\n');
    await begun;
    const other = open(port);
    const answer = text(other);
    other.write('GET /next HTTP/1.1\r\n');
    await vi.waitFor(() => {
      expect(other.bytesWritten).toBeGreaterThan(0);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const stopped = app.stop({ timeout: 2_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    other.write('Host: x\r\n\r\n');
    expect(await answer).toMatch(/^HTTP\/1.1 200 [^]*next$/);
    expect(await read).toMatch(/slow$/);
    await stopped;
  });

  it('ends upgraded connections and hanging requests after the timeout', async () => {
    const app = make({ keepAliveTimeout: 1_000 });
    const aborted = new Promise<void>((resolve) => {
      app.get('/hang', ({ signal }) => {
        signal.addEventListener('abort', () => {
          resolve();
        });
        return new Promise(() => undefined);
      });
    });
    app.engine.fastify.server.on('upgrade', (_request, socket) => {
      socket.on('error', () => undefined);
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n',
      );
    });
    const { port, url } = await app.start({ host: '127.0.0.1' });
    const socket = open(port);
    socket.write(
      'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n',
    );
    await once(socket, 'data');
    const hanging = fetch(`${url}/hang`).catch(() => 'cut');
    await vi.waitFor(async () => {
      expect(
        await new Promise((resolve) => {
          app.engine.fastify.server.getConnections((_error, count) => {
            resolve(count);
          });
        }),
      ).toBe(2);
    });
    const closed = once(socket, 'close');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await app.stop({ timeout: 50 });
    await closed;
    await aborted;
    expect(await hanging).toBe('cut');
  });

  it("answers a request past Fastify's handlerTimeout with 503, once", async () => {
    const app = make({ handlerTimeout: 30 });
    const statuses: (number | undefined)[] = [];
    app
      .get('/', async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return 'too late';
      })
      .onResponse((_call, { status }) => {
        statuses.push(status);
      });
    const { url } = await app.start({ host: '127.0.0.1' });
    const response = await fetch(url);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: 503 });
    await vi.waitFor(() => {
      expect(statuses).toEqual([503]);
    });
  });
});
