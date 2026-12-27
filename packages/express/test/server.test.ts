import { EventEmitter, once } from 'node:events';
import {
  Agent,
  createServer,
  get as httpGet,
  type IncomingMessage,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect, type Socket } from 'node:net';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import type { Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inject, type Application } from '@kiotajs/core';
import type { HttpApp } from '@kiotajs/core/engine';
import {
  ExpressEngine,
  ExpressResponseKey,
  type ExpressEngineOptions,
} from '../src/index.js';
import { make as makeApp } from './make.js';

const apps: Application<ExpressEngine>[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const app of apps.splice(0)) await app.stop({ timeout: 100 });
});

/** An app that is stopped after the test. */
function make(options?: ExpressEngineOptions): Application<ExpressEngine> {
  const { app } = makeApp(options);
  apps.push(app);
  return app;
}

/** A connection to `port` that is closed after the test. */
function open(port: number): Socket {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  sockets.push(socket);
  return socket;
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
      .onResponse(({ path }) => ended.push(path));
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
    const socket = open(port);
    socket.write(
      'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n',
    );
    const [head] = (await once(socket, 'data')) as [Buffer];
    expect(head.toString()).toMatch(/^HTTP\/1.1 101/);
    socket.write('hello');
    const [echoed] = (await once(socket, 'data')) as [Buffer];
    expect(echoed.toString()).toBe('hello');
    const closed = once(socket, 'close');
    await app.stop({ timeout: 50 });
    await closed;
  });

  it('rejects start when the port is taken, and stops the app', async () => {
    const { port } = await make().start({ host: '127.0.0.1' });
    let stopped = false;
    const second = make().onStopped(() => {
      stopped = true;
    });
    // The code, not the message: Bun words the message differently.
    await expect(
      second.start({ port, host: '127.0.0.1' }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(stopped).toBe(true);
  });

  it('can be stopped twice and started again', async () => {
    const engine = new ExpressEngine();
    const answer = (text: string): HttpApp => ({
      match: () => ({ params: {} }),
      handle: ({ response }) => {
        (response as Response).send(text);
        return Promise.resolve();
      },
      handleUnmatched: () => Promise.resolve(),
      fail: () => Promise.resolve(),
    });
    await engine.start(answer('first'), { host: '127.0.0.1' });
    await engine.stop();
    await engine.stop();
    const { port } = await engine.start(answer('second'), {
      host: '127.0.0.1',
    });
    const response = await fetch(`http://127.0.0.1:${String(port)}/`);
    expect(await response.text()).toBe('second');
    await engine.stop();
  });
});

describe('Stopping on Express', () => {
  it("closes kept-alive connections once their responses end, so clients can't hold it open", async () => {
    const events = new EventEmitter();
    const app = make()
      .get('/fast', () => 'ok')
      .get('/slow', async () => {
        events.emit('begun');
        await once(events, 'finish');
        return 'done';
      })
      .get(
        '/stream',
        inject([ExpressResponseKey], (response) => {
          response.write('a');
          void once(events, 'finish').then(() => response.end('b'));
          events.emit('begun');
        }),
      );
    const { url } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true });
    const get = async (path: string) => {
      const [response] = (await once(
        httpGet(url + path, { agent }),
        'response',
      )) as [IncomingMessage];
      const { connection } = response.headers;
      return { connection, body: await text(response) };
    };
    try {
      expect(await get('/fast')).toEqual({
        connection: 'keep-alive',
        body: 'ok',
      });
      const answers: ReturnType<typeof get>[] = [];
      for (const path of ['/slow', '/stream']) {
        const begun = once(events, 'begun');
        answers.push(get(path));
        await begun;
      }

      const at = performance.now();
      const stopped = app.stop();
      events.emit('finish');
      const [slow, stream] = await Promise.all(answers);
      expect(slow).toEqual({ connection: 'close', body: 'done' });
      expect(stream?.body).toBe('ab');
      await stopped;
      // Well under Node's 5 second keep-alive timeout.
      expect(performance.now() - at).toBeLessThan(1_000);
    } finally {
      agent.destroy();
    }
  });

  it('stops after a stream and another request on its connection', async () => {
    const app = make()
      .get('/stream', () => Readable.from(['a', 'b']))
      .get('/', () => 'home');
    const { url } = await app.start({ host: '127.0.0.1' });
    expect(await (await fetch(`${url}/stream`)).text()).toBe('ab');
    expect(await (await fetch(url)).text()).toBe('home');
    await app.stop();
  });

  it('stops with a connection open that sent no request', async () => {
    const app = make();
    const { port, url } = await app.start({ host: '127.0.0.1' });
    await once(open(port), 'connect');
    // Until the server has taken the connection.
    await fetch(url);
    // Bun leaves the connection open, but doesn't wait for it either.
    await app.stop();
  });

  it('aborts call.signal of the requests that its timeout closes', async () => {
    const entered = Promise.withResolvers<AbortSignal>();
    const app = make().get('/hang', ({ signal }) => {
      entered.resolve(signal);
      return new Promise(() => undefined);
    });
    const { url } = await app.start({ host: '127.0.0.1' });
    const request = fetch(`${url}/hang`).catch(() => undefined);
    const signal = await entered.promise;
    expect(signal.aborted).toBe(false);
    await app.stop({ timeout: 20 });
    await vi.waitFor(() => {
      expect(signal.aborted).toBe(true);
    });
    await request;
  });
});

describe('call.signal on Express', () => {
  it('is aborted already when first read after the client left', async () => {
    const entered = Promise.withResolvers<undefined>();
    const left = Promise.withResolvers<undefined>();
    const read = Promise.withResolvers<boolean>();
    const app = make().get('/late', async (call) => {
      entered.resolve(undefined);
      await left.promise;
      read.resolve(call.signal.aborted);
      return 'late';
    });
    const { url } = await app.start({ host: '127.0.0.1' });
    const client = new AbortController();
    const request = fetch(`${url}/late`, { signal: client.signal });
    await entered.promise;
    client.abort();
    await expect(request).rejects.toThrow();
    // Until the server has seen the connection close.
    await setTimeout(50);
    left.resolve(undefined);
    expect(await read.promise).toBe(true);
  });
});
