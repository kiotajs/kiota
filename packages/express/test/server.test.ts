import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { text } from 'node:stream/consumers';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { connect, type Socket } from 'node:net';
import { EventEmitter, once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Application } from '@kiotajs/core';
import { ExpressEngine, type ExpressEngineOptions } from '../src/index.js';

const apps: Application<ExpressEngine>[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const app of apps.splice(0)) await app.stop({ timeout: 100 });
});

function make(options?: ExpressEngineOptions): Application<ExpressEngine> {
  const app = new Application(new ExpressEngine(options), { config: {} });
  apps.push(app);
  return app;
}

describe('The HTTP server', () => {
  it('is reachable from when it listens until the engine stops', async () => {
    const app = make().get('/', () => 'ok');
    app.onReady(() => {
      const { server } = app.engine;
      if (server !== undefined) server.keepAliveTimeout = 65_000;
    });
    expect(app.engine.server).toBeUndefined();
    const { url } = await app.start({ host: '127.0.0.1' });
    expect(app.engine.server?.keepAliveTimeout).toBe(65_000);
    const response = await fetch(url);
    expect(response.headers.get('keep-alive')).toBe('timeout=65');
    await app.stop();
    expect(app.engine.server).toBeUndefined();
  });

  it('is the one createServer makes', async () => {
    const made = createServer();
    const app = make({
      createServer: (listener) => made.on('request', listener),
    }).get('/', () => 'ok');
    const { url } = await app.start({ host: '127.0.0.1' });
    expect(app.engine.server).toBe(made);
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it('says https in the address for an HTTPS server', async () => {
    // Without a certificate it listens, which is all this needs.
    const app = make({
      createServer: (listener) => createHttpsServer(listener),
    });
    const { url } = await app.start({ host: '127.0.0.1' });
    expect(url).toMatch(/^https:/);
  });

  // Bun and Deno have no cipher that needs no certificate.
  it.skipIf('Bun' in globalThis || 'Deno' in globalThis)(
    'stops without waiting for an HTTPS connection that sent no request, but for one in flight',
    async () => {
      const cipher = {
        ciphers: 'AECDH-AES128-SHA:@SECLEVEL=0',
        maxVersion: 'TLSv1.2',
      } as const;
      const events = new EventEmitter();
      const app = make({
        createServer: (listener) => createHttpsServer(cipher, listener),
      }).get('/slow', async () => {
        events.emit('begun');
        await once(events, 'finish');
        return 'done';
      });
      const { port } = await app.start({ host: '127.0.0.1' });
      const open = async (): Promise<TLSSocket> => {
        const socket = connectTls({
          ...cipher,
          port,
          host: '127.0.0.1',
          rejectUnauthorized: false,
        });
        await once(socket, 'secureConnect');
        return socket;
      };
      const silent = await open();
      const busy = await open();
      const begun = once(events, 'begun');
      busy.write('GET /slow HTTP/1.1\r\nHost: x\r\n\r\n');
      const answer = text(busy);
      await begun;

      const stopped = app.stop({ timeout: Infinity });
      silent.resume();
      await once(silent, 'close');
      events.emit('finish');
      expect(await answer).toContain('done');
      await stopped;
    },
  );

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
    const socket = connect(port, '127.0.0.1');
    sockets.push(socket);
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

  it('takes an upgrade listener, and stop ends upgraded connections', async () => {
    const app = make();
    app.onReady(() => {
      app.engine.server?.on('upgrade', (_request, socket) => {
        socket.on('error', () => undefined);
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n',
        );
        socket.pipe(socket);
      });
    });
    const { port } = await app.start({ host: '127.0.0.1' });
    const socket = connect(port, '127.0.0.1');
    sockets.push(socket);
    socket.write(
      'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n',
    );
    const [head] = (await once(socket, 'data')) as [Buffer];
    expect(head.toString()).toMatch(/^HTTP\/1.1 101/);
    socket.write('hello');
    const [echoed] = (await once(socket, 'data')) as [Buffer];
    expect(echoed.toString()).toBe('hello');
    socket.on('error', () => undefined);
    const closed = once(socket, 'close');
    await app.stop({ timeout: 50 });
    await closed;
  });
});

describe('bodyLimit', () => {
  const post = async (
    options: ExpressEngineOptions | undefined,
    path: string,
    size: number,
  ): Promise<number> => {
    const app = make(options)
      .post('/json', ({ readBody }) => readBody(() => 'ok'))
      .post('/raw', async ({ readRawBody }) => (await readRawBody()).length);
    const { url } = await app.start({ host: '127.0.0.1' });
    const response = await fetch(url + path, {
      method: 'POST',
      headers: {
        'content-type': path === '/json' ? 'application/json' : 'image/png',
      },
      body: JSON.stringify({ text: 'x'.repeat(size) }),
    });
    await response.text();
    return response.status;
  };

  it.each(['/json', '/raw'])('limits what %s reads', async (path) => {
    expect(await post(undefined, path, 150_000)).toBe(413);
    expect(await post({ bodyLimit: '1mb' }, path, 150_000)).toBe(200);
    expect(await post({ bodyLimit: 10 }, path, 100)).toBe(413);
  });
});
