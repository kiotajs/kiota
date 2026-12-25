import { describe, expect, it } from 'vitest';
import { inject, Application } from '@kiotajs/core';
import { FastifyReplyKey, FastifyEngine } from '../src/index.js';

/** An app whose routes answer with their index and parameters, asked without a socket. */
async function table(...routes: readonly string[]) {
  const app = new Application(new FastifyEngine(), { config: {} });
  for (const [index, route] of routes.entries()) {
    const [method = '', path = ''] = route.split(' ');
    app.route(
      method as 'GET',
      path,
      inject([FastifyReplyKey], (response, { params }) => {
        const answer = `${String(index)} ${JSON.stringify(params)}`;
        response.header('x-route', encodeURI(answer));
      }),
    );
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
  };
}

describe("Routing behind Fastify's router", () => {
  it('gives a request to the first route added that matches, not the most specific', async () => {
    const { app, ask } = await table('GET /:a/list', 'GET /users/:id');
    expect(await ask('GET', '/users/list')).toBe('0 {"a":"users"}');
    expect(await ask('HEAD', '/users/list')).toBe('0 {"a":"users"}');
    expect(await ask('GET', '/users/7')).toBe('1 {"id":"7"}');
    await app.stop();
  });

  it('matches text as kiota does, where Fastify would decode it first', async () => {
    const { app, ask } = await table('GET /abc', 'GET /:name');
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
});
