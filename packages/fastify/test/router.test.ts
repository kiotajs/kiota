import { describe, expect, it } from 'vitest';
import { Application } from '@kiotajs/core';
import { matchPath, parsePath } from '@kiotajs/core/engine';
import { FastifyEngine } from '../src/index.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** What the tests' `onRequest` hook puts in `x-tag`. */
    readonly tag?: string;
  }
}

/** An app whose routes answer with their index and parameters, asked without a socket. */
async function table(...routes: readonly string[]) {
  return tagged(false, ...routes);
}

/**
 * The same, where with `tags` every other route has a `config` with its
 * index, checked by a hook: it must be that of the route that answers.
 */
async function tagged(tags: boolean, ...routes: readonly string[]) {
  const app = new Application(new FastifyEngine(), { config: {} });
  app.engine.fastify.addHook('onRequest', (request, reply, done) => {
    reply.header('x-tag', request.routeOptions.config.tag ?? 'none');
    done();
  });
  const added: { method: string; path: string }[] = [];
  for (const route of routes) {
    const [method = '', path = ''] = route.split(' ');
    const answer = `${String(added.length)} `;
    const tag = added.length % 2 === 0 ? String(added.length) : undefined;
    // Fastify's router can't hold these, so they can't have a `config`.
    const engine =
      !tags || tag === undefined || path.includes('%2F')
        ? {}
        : { engine: { config: { tag } } };
    try {
      app.route(
        method as 'GET',
        path,
        ({ params, response }) => {
          const got = String(response.getHeader('x-tag'));
          const own = 'engine' in engine ? tag : 'none';
          if (got !== own) throw new Error(`${path} ran the hooks of ${got}`);
          const text = answer + JSON.stringify(params);
          response.header('x-route', encodeURI(text));
        },
        engine,
      );
    } catch (error) {
      // Hidden by one before it: the app refuses it.
      expect(String(error)).toMatch(/never run/);
      continue;
    }
    added.push({ method, path });
  }
  await app.start({ host: '127.0.0.1' });
  return {
    app,
    ask: async (method: string, path: string): Promise<string | undefined> => {
      const response = await app.engine.fastify.inject({
        method: method as 'GET',
        url: path,
      });
      const header = response.headers['x-route'];
      return header === undefined ? undefined : decodeURI(String(header));
    },
    /** What kiota's rules say: the first route added that matches. */
    expected: (method: string, path: string): string | undefined => {
      for (const [index, route] of added.entries()) {
        const head = method === 'HEAD' && route.method === 'GET';
        if (route.method !== method && !head) continue;
        const params = matchPath(parsePath(route.path), path);
        if (params !== undefined) {
          return `${String(index)} ${JSON.stringify(params)}`;
        }
      }
      return undefined;
    },
  };
}

describe("Routing on Fastify's router", () => {
  it('gives a request to the first route added that matches, not the most specific', async () => {
    const { app, ask } = await table('GET /:a/list', 'GET /users/:id');
    expect(await ask('GET', '/users/list')).toBe('0 {"a":"users"}');
    expect(await ask('HEAD', '/users/list')).toBe('0 {"a":"users"}');
    expect(await ask('GET', '/users/7')).toBe('1 {"id":"7"}');
    await app.stop();
  });

  it('finds the route behind one that only Fastify thinks matches', async () => {
    const { app, ask } = await table('GET /abc', 'GET /:name', 'GET /x%2Fy');
    // `/%61bc` is `/abc` to Fastify's router, and other text to kiota.
    expect(await ask('GET', '/%61bc')).toBe('1 {"name":"abc"}');
    await app.stop();
  });

  it("answers paths Fastify's router can't hold", async () => {
    const { app, ask } = await table('GET /a%2Fb', 'GET /a%2Ab', 'GET /:id');
    expect(await ask('GET', '/a%2fb')).toBe('0 {}');
    expect(await ask('GET', '/a%2Ab')).toBe('1 {}');
    expect(await ask('GET', '/a')).toBe('2 {"id":"a"}');
    await app.stop();
  });

  it('takes parameters of any length, and names the same place twice', async () => {
    const { app, ask } = await table('GET /u/:id', 'GET /u/:name/posts');
    const long = 'x'.repeat(2_000);
    expect(await ask('GET', `/u/${long}`)).toBe(`0 {"id":"${long}"}`);
    expect(await ask('GET', '/u/ada/posts')).toBe('1 {"name":"ada"}');
    await app.stop();
  });

  it('answers HEAD with a HEAD route added before the GET one', async () => {
    const { app, ask } = await table('HEAD /u/:id', 'GET /u/:name');
    expect(await ask('HEAD', '/u/7')).toBe('0 {"id":"7"}');
    expect(await ask('GET', '/u/7')).toBe('1 {"name":"7"}');
    await app.stop();
  });

  // Deno's server refuses such a request.
  it.skipIf('Deno' in globalThis)(
    'reads the path of an absolute request target',
    async () => {
      const app = new Application(new FastifyEngine()).get(
        '/users/:id',
        ({ path, params, query }) => ({
          path,
          params,
          page: query.get('page'),
        }),
      );
      const { port } = await app.start({ host: '127.0.0.1' });
      const { text } = await import('node:stream/consumers');
      const { connect } = await import('node:net');
      const socket = connect(port, '127.0.0.1');
      socket.write(
        'GET http://example.com/users/7?page=2 HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n',
      );
      expect(await text(socket)).toContain(
        '{"path":"/users/7","params":{"id":"7"},"page":"2"}',
      );
      await app.stop();
    },
  );

  it("runs the hooks of the route that answers, not of the one Fastify's router prefers", async () => {
    const app = new Application(new FastifyEngine(), { config: {} });
    app.engine.fastify.addHook('onRequest', (request, reply, done) => {
      reply.header('x-tag', request.routeOptions.config.tag ?? 'none');
      done();
    });
    const tag = (name: string) => ({ engine: { config: { tag: name } } });
    app
      .get('/:a/list', () => 'ok', tag('list'))
      .get('/users/:id', () => 'ok')
      .get('/%61bc/:x', () => 'ok', tag('escaped'))
      .get('/abc/y', () => 'ok')
      .get('/a%2Fb', () => 'ok')
      .get('/:id', () => 'ok', tag('id'));
    await app.start({ host: '127.0.0.1' });
    const ask = async (url: string): Promise<unknown> => {
      const response = await app.engine.fastify.inject(url);
      expect(response.statusCode).toBe(200);
      return response.headers['x-tag'];
    };
    expect(await ask('/users/list')).toBe('list');
    expect(await ask('/users/7')).toBe('none');
    expect(await ask('/%61bc/y')).toBe('escaped');
    expect(await ask('/abc/y')).toBe('none');
    expect(await ask('/a%2Fb')).toBe('none');
    expect(await ask('/%61%62')).toBe('id');
    await app.stop();
  });

  it("refuses a config for a path Fastify's router can't hold", async () => {
    const app = new Application(new FastifyEngine(), { config: {} });
    app.get('/a%2Fb', () => 'ok', { engine: { config: { tag: 'a' } } });
    await expect(app.start({ host: '127.0.0.1' })).rejects.toThrow(
      /GET \/a%2Fb can't have a config/,
    );
    await app.stop();
  });

  it.each([
    ["agrees with kiota's rules on many tables of routes", false],
    ["runs each route's hooks with its own config on many tables", true],
  ])('%s', async (_name, tags) => {
    const pick = random(7);
    const inRoutes = ['a', 'B', 'x.y', 'x-y', 'é', '%61', 'a%2Fb', ':p', ':q'];
    const inPaths = ['a', 'b', 'x.y', 'X-Y', '%C3%A9', '%61', 'a%2fb', '', 'z'];
    const path = (parts: readonly string[], length: number): string[] =>
      Array.from({ length }, () => parts[pick(parts.length)] ?? '');
    for (let round = 0; round < 60; round += 1) {
      const routes = Array.from({ length: 1 + pick(6) }, () => {
        // Each parameter needs a name of its own.
        const parts = path(inRoutes, pick(4)).map((part, index) =>
          part.startsWith(':') ? part + String(index) : part,
        );
        if (pick(4) === 0) parts.push('*rest');
        const method = ['GET', 'HEAD', 'POST'][pick(3)] ?? 'GET';
        return `${method} /${parts.join('/')}`;
      });
      const { app, ask, expected } = await tagged(tags, ...routes);
      for (let request = 0; request < 20; request += 1) {
        const method = ['GET', 'HEAD', 'POST'][pick(3)] ?? 'GET';
        const url = `/${path(inPaths, pick(4)).join('/')}`;
        expect(
          await ask(method, url),
          `${method} ${url} on ${routes.join(', ')}`,
        ).toBe(expected(method, url));
      }
      await app.stop();
    }
  });
});

/** Numbers below what it is asked for, the same ones each run (mulberry32). */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}
