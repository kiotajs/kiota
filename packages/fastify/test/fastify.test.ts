import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  inject,
  Application,
  HttpError,
  reply,
  respondsItself,
  type InterceptorFunction,
  type Module,
  type RouteGroup,
} from '@kiotajs/core';
import { testClient, testLogger } from '@kiotajs/testing';
import type {
  FastifyInstance,
  FastifyPluginCallback,
  FastifyReply,
  FastifyRequest,
} from 'fastify';
import {
  FastifyEngine,
  FastifyReplyKey,
  FastifyRequestKey,
  type FastifyEngineOptions,
} from '../src/index.js';

/** An app on Fastify that logs to `log`, not to the console. */
function make(options?: FastifyEngineOptions) {
  const log = testLogger();
  const app = new Application(new FastifyEngine(options), { config: {}, log });
  return { app, log };
}

/** A pause, as an async hook has. */
const pause = (): Promise<void> => sleep(5);

describe('FastifyEngine', () => {
  it('serves routes, with the request and reply in the scope', async () => {
    class Greeter {
      constructor(
        private readonly request: FastifyRequest,
        private readonly reply: FastifyReply,
      ) {}
      greet(): string {
        this.reply.header('x-greeted', 'yes');
        return `Hello, ${(this.request.params as { name: string }).name}!`;
      }
    }
    const { app } = make();
    app.container.class(Greeter, [FastifyRequestKey, FastifyReplyKey], {
      lifetime: 'scoped',
    });
    app.get('/hello/:name', ({ scope }) => scope.get(Greeter).greet());
    await using client = await testClient(app);

    const response = await client.get('/hello/kiota');
    expect(await response.text()).toBe('Hello, kiota!');
    expect(response.headers.get('x-greeted')).toBe('yes');
  });

  it('sends each kind of value with its type, unless the handler set one', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3]);
    const { app } = make();
    app
      .get('/text', () => 'é')
      .get('/page', () =>
        reply(200, '<p>é</p>', { 'Content-Type': 'text/html' }),
      )
      .get(
        '/own',
        inject([FastifyReplyKey], (response) => {
          response.type('text/csv');
          return 'a,b';
        }),
      )
      .get('/json', () => ({ é: 1 }))
      .get('/number', () => 7)
      .get('/hal', () =>
        reply(200, { a: 1 }, { 'content-type': 'application/hal+json' }),
      )
      .get('/csv-object', () => reply(200, [1], { 'content-type': 'text/csv' }))
      .get('/buffer', () => Buffer.from(bytes))
      .get('/view', () => new DataView(bytes.buffer, 1, 2))
      .get('/array-buffer', () =>
        reply(200, bytes.buffer, { 'content-type': 'image/png' }),
      );
    await using client = await testClient(app);

    const read = async (path: string) => {
      const response = await client.get(path);
      const body = Buffer.from(await response.arrayBuffer());
      return [response.headers.get('content-type'), body.toString()];
    };
    const utf8 = '; charset=utf-8';
    expect(await read('/text')).toEqual([`text/plain${utf8}`, 'é']);
    expect(await read('/page')).toEqual([`text/html${utf8}`, '<p>é</p>']);
    expect(await read('/own')).toEqual([`text/csv${utf8}`, 'a,b']);
    expect(await read('/json')).toEqual([`application/json${utf8}`, '{"é":1}']);
    expect(await read('/number')).toEqual([`application/json${utf8}`, '7']);
    expect(await read('/hal')).toEqual([
      `application/hal+json${utf8}`,
      '{"a":1}',
    ]);
    expect(await read('/csv-object')).toEqual([`text/csv${utf8}`, '[1]']);
    const octets = 'application/octet-stream';
    expect(await read('/buffer')).toEqual([octets, '\0\x01\x02\x03']);
    expect(await read('/view')).toEqual([octets, '\x01\x02']);
    expect(await read('/array-buffer')).toEqual([
      'image/png',
      '\0\x01\x02\x03',
    ]);
  });

  it('lets a handler respond itself, now or later', async () => {
    const { app } = make();
    app
      .get(
        '/now',
        inject([FastifyReplyKey], (response) => {
          response.code(202).send('now');
        }),
      )
      .get(
        '/returned',
        inject([FastifyReplyKey], (response) =>
          response.code(202).send('returned'),
        ),
      )
      .get(
        '/later',
        inject([FastifyReplyKey], (response) => {
          setTimeout(() => {
            response.code(202).send('later');
          }, 5);
          return respondsItself;
        }),
      )
      .get(
        '/redirect',
        inject([FastifyReplyKey], (response) => response.redirect('/now', 303)),
      )
      .get(
        '/hijacked',
        inject([FastifyReplyKey], (response) => {
          response.hijack();
          response.raw.writeHead(202);
          response.raw.end('hijacked');
        }),
      )
      .get(
        '/not-found',
        inject([FastifyReplyKey], (response) => {
          response.callNotFound();
          return respondsItself;
        }),
      )
      .get('/nothing', () => undefined);
    await using client = await testClient(app);

    for (const path of ['now', 'returned', 'later', 'hijacked']) {
      const response = await client.get(`/${path}`);
      expect(response.status, path).toBe(202);
      expect(await response.text()).toBe(path);
    }
    const moved = await client.get('/redirect', { redirect: 'manual' });
    expect(moved.status).toBe(303);
    expect((await client.get('/not-found')).status).toBe(404);
    expect((await client.get('/nothing')).status).toBe(204);
  });

  it('answers once when a handler responds itself behind a slow onSend hook', async () => {
    const { app, log } = make();
    app.engine.fastify.addHook('onSend', async (_request, _reply, payload) => {
      await pause();
      return payload;
    });
    app
      .get(
        '/now',
        inject([FastifyReplyKey], (response) => {
          response.send('sent');
        }),
      )
      .get(
        '/returned',
        inject([FastifyReplyKey], (response) => response.send('sent')),
      )
      .get(
        '/throws',
        inject([FastifyReplyKey], (response) => {
          response.send('sent');
          throw new Error('too late');
        }),
      );
    await using client = await testClient(app);

    for (const path of ['/now', '/returned', '/throws']) {
      const response = await client.get(path);
      expect(response.status, path).toBe(200);
      expect(await response.text()).toBe('sent');
    }
    expect(log.lines('error')).toHaveLength(1);
  });

  it('says that text is UTF-8, whatever charset the handler names', async () => {
    const { app } = make();
    app.get('/', ({ query }) =>
      reply(200, 'é', { 'content-type': query.get('type') ?? '' }),
    );
    await using client = await testClient(app);
    for (const [type, sent] of [
      ['text/html; charset=latin1', 'text/html; charset=utf-8'],
      ['text/html;charset="latin1"; x=1', 'text/html; x=1; charset=utf-8'],
      ['text/html; charset=UTF-8', 'text/html; charset=UTF-8'],
      ['text/html', 'text/html; charset=utf-8'],
    ] as const) {
      const response = await client.get(`/?type=${encodeURIComponent(type)}`);
      expect(response.headers.get('content-type')).toBe(sent);
      expect(await response.text()).toBe('é');
    }
  });

  it("sends the reply's headers in place of ones set before, and keeps all cookies", async () => {
    const { app } = make();
    const setsHeaders: InterceptorFunction = (call, next) => {
      call.setHeader('cache-control', 'no-store');
      call.appendHeader('set-cookie', 'c=3');
      return next.handle(call);
    };
    app
      .get(
        '/',
        inject([FastifyReplyKey], (response) => {
          response.header('set-cookie', 'old=1').header('x-a', 'old');
          return reply(200, 'ok', {
            'X-A': 'new',
            'set-cookie': ['a=1', 'b=2'],
          });
        }),
      )
      .get(
        '/call',
        { interceptors: [setsHeaders] },
        inject([FastifyReplyKey], (response) => {
          response.header('Cache-Control', 'private');
          response.header('set-cookie', 'o=1');
          return 'ok';
        }),
      );
    await using client = await testClient(app);

    const replaced = await client.get('/');
    expect(replaced.headers.get('x-a')).toBe('new');
    expect(replaced.headers.getSetCookie()).toEqual(['old=1', 'a=1', 'b=2']);
    const own = await client.get('/call');
    expect(own.headers.get('cache-control')).toBe('private');
    expect(own.headers.getSetCookie()).toEqual(['o=1', 'c=3']);
  });

  it('answers a reply it cannot send without its status and headers', async () => {
    const { app, log } = make();
    const headers = { 'cache-control': 'max-age=60' };
    app
      .get('/json', () => reply(201, { big: 1n }, headers))
      .get('/header', () => reply(201, 'x', { ...headers, 'x-bad': 'a\nb' }))
      .get('/status', () => reply(99, 'x', headers));
    await using client = await testClient(app);

    for (const path of ['/json', '/header', '/status']) {
      const response = await client.get(path);
      expect(response.status, path).toBe(500);
      expect(response.headers.has('cache-control'), path).toBe(false);
      expect(await response.json()).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
      });
    }
    expect(log.lines('error')).toHaveLength(3);
  });

  it('answers OPTIONS and other methods with the allowed ones', async () => {
    const { app } = make();
    app.get('/items', () => []).post('/items', () => reply(201));
    await using client = await testClient(app);
    for (const [method, status] of [
      ['OPTIONS', 204],
      ['DELETE', 405],
    ] as const) {
      const response = await client.request('/items', { method });
      expect(response.status).toBe(status);
      expect(response.headers.get('allow')).toBe('GET, HEAD, POST');
    }
  });

  it('refuses options it depends on', () => {
    const refused: [Record<string, unknown>, RegExp][] = [
      [{ bodyLimit: 10 }, /application's own `bodyLimit`/],
      [{ http2: true }, /http2/],
      [{ frameworkErrors: () => undefined }, /frameworkErrors/],
    ];
    for (const [options, message] of refused) {
      expect(() => new FastifyEngine(options)).toThrow(message);
    }
  });
});

describe('Errors on Fastify', () => {
  it('sends an error nothing answered as Problem Details, and logs it', async () => {
    const { app, log } = make();
    const error = new Error('db down');
    app
      .get('/', () => {
        throw error;
      })
      .get('/status', () => {
        throw Object.assign(new Error('secret'), {
          statusCode: 503,
          headers: { 'retry-after': '5' },
        });
      })
      .get('/client', () => {
        throw Object.assign(new Error('secret'), { statusCode: 404 });
      })
      .get('/string', () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- what a careless library does
        throw 'secret';
      });
    await using client = await testClient(app);

    const response = await client.get('/');
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
    expect(log.entries.filter(({ level }) => level === 'error')).toEqual([
      { level: 'error', message: 'A request failed', fields: { err: error } },
    ]);
    const busy = await client.get('/status');
    expect([busy.status, busy.headers.get('retry-after')]).toEqual([503, '5']);
    expect(await busy.text()).not.toContain('secret');
    const missing = await client.get('/client');
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain('secret');
    const thrown = await client.get('/string');
    expect(thrown.status).toBe(500);
    expect(await thrown.text()).not.toContain('secret');
  });

  it('gives an error nothing answered to the error handler and hooks of Fastify', async () => {
    const { app, log } = make();
    const seen: string[] = [];
    const { fastify } = app.engine;
    fastify.addHook('onError', async (_request, _reply, error) => {
      await pause();
      seen.push(error.message);
    });
    fastify.setErrorHandler<Error>((error, _request, response) =>
      response.code(500).send({ mine: error.message }),
    );
    app
      .get('/error', () => {
        throw new Error('oops');
      })
      .get('/http-error', () => {
        throw new HttpError(409, 'Taken');
      });
    await using client = await testClient(app);

    const response = await client.get('/error');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ mine: 'oops' });
    expect((await client.get('/http-error')).status).toBe(409);
    expect(seen).toEqual(['oops']);
    expect(log.lines('error')).toEqual([]);
  });

  it('answers for the URL a hook gave the request, in place of its own', async () => {
    const { app } = make();
    app.engine.fastify.addHook('onRequest', (request, _reply, done) => {
      if (request.raw.url === '/old/7') request.raw.url = '/new/8';
      done();
    });
    app
      .get('/old/:id', () => 'old')
      .get(
        '/new/:id',
        inject([FastifyRequestKey], (request, { params }) => [
          params.id,
          request.params,
        ]),
      );
    await using client = await testClient(app);
    const response = await client.get('/old/7');
    expect(await response.json()).toEqual(['8', { id: '8' }]);
  });

  it('sends through a `send` that a hook put on the reply', async () => {
    const { app } = make();
    const { fastify } = app.engine;
    const sent: string[] = [];
    const wrap = (name: string, response: FastifyReply): void => {
      const send = response.send.bind(response);
      response.send = (...args) => {
        sent.push(name);
        return send(...args);
      };
    };
    fastify.addHook('onRequest', (_request, response, done) => {
      wrap('request', response);
      done();
    });
    fastify.addHook('onError', (_request, response, _error, done) => {
      wrap('error', response);
      done();
    });
    app
      .get('/ok', () => 'ok')
      .get('/error', () => {
        throw new Error('oops');
      });
    await using client = await testClient(app);
    expect(await (await client.get('/ok')).text()).toBe('ok');
    expect(sent).toEqual(['request']);
    expect((await client.get('/error')).status).toBe(500);
    expect(sent).toContain('error');
  });

  it('tells response hooks why a stream of objects failed', async () => {
    const { app } = make();
    const seen: unknown[] = [];
    app
      .get('/objects', () => Readable.from([{ a: 1 }]))
      .onResponse((_call, { error }) => {
        seen.push(error);
      });
    await using client = await testClient(app);
    expect((await client.get('/objects')).status).toBe(500);
    expect(seen).toEqual([expect.any(TypeError)]);
  });

  it("answers a plugin's errors through the app", async () => {
    const { app, log } = make();
    const seen: (number | undefined)[] = [];
    app.engine.fastify.addHook('onRequest', async (request) => {
      await pause();
      const status = Number(request.headers['x-fail'] ?? 0);
      if (status === 0) return;
      throw Object.assign(new Error('no detail'), { statusCode: status });
    });
    app
      .intercept((call, next) => {
        call.setHeader('x-app', 'yes');
        return next.handle(call);
      })
      .onResponse((_call, info) => {
        seen.push(info.status);
      })
      .get('/', () => 'ok');
    await using client = await testClient(app);
    const get = (status: string) =>
      client.get('/', { headers: { 'x-fail': status } });

    expect(await (await client.get('/')).text()).toBe('ok');
    const refused = await get('429');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('x-app')).toBe('yes');
    expect(await refused.json()).toEqual({
      type: 'about:blank',
      title: 'Too Many Requests',
      status: 429,
    });
    const failed = await get('500');
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('no detail');
    // Nothing in the app answered the last one.
    expect(seen).toEqual([200, 429, undefined]);
    expect(log.lines('error')).toHaveLength(1);
  });

  it('answers a malformed path through the app, and an error of its handler itself', async () => {
    const { app, log } = make();
    app
      .exception(HttpError, (error) => {
        if (error.status === 400) throw new Error('secret');
        throw error;
      })
      .get('/:id', ({ params }) => params.id);
    await using client = await testClient(app);
    const response = await client.get('/%E0%A4%A');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret');
    expect(log.lines('error')).toHaveLength(1);
  });

  it('answers a failing onSend hook once, as Problem Details', async () => {
    const { app, log } = make();
    let failures = 1;
    app.engine.fastify.addHook('onSend', async (_request, _reply, payload) => {
      await pause();
      if (failures-- > 0) throw new Error('secret');
      return payload;
    });
    app.get('/', () => 'ok');
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ status: 500 });
    expect(log.lines('error')).toHaveLength(1);
  });

  it('logs errors after a complete response, and cuts one that began', async () => {
    const { app, log } = make();
    app
      .get(
        '/late',
        inject([FastifyReplyKey], (response) => {
          response.send('sent');
          throw new Error('late');
        }),
      )
      .get(
        '/partial',
        inject([FastifyReplyKey], async (response) => {
          response.raw.write('partial');
          // Until the client has it: Deno's `fetch` tries again when cut before.
          await pause();
          throw new Error('partial');
        }),
      );
    await using client = await testClient(app);

    expect(await (await client.get('/late')).text()).toBe('sent');
    await expect(
      client.get('/partial').then((response) => response.text()),
    ).rejects.toThrow();
    expect(log.lines('error')).toEqual([
      'error: An error came after the response was sent',
      'error: A request failed after its response began',
    ]);
  });

  it('closes the plugins an onStart hook loaded when a later one fails, and loads none for it', async () => {
    const events: string[] = [];
    const plugin: FastifyPluginCallback = (scope, _options, done) => {
      events.push('opened');
      scope.addHook('onClose', () => {
        events.push('closed');
        return Promise.resolve();
      });
      done();
    };
    const fail = () => {
      throw new Error('no migration');
    };
    const loaded = make().app;
    loaded
      .onStart(async () => {
        await loaded.engine.fastify.register(plugin);
      })
      .onStart(fail);
    await expect(loaded.start()).rejects.toThrow('no migration');
    expect(events).toEqual(['opened', 'closed']);
    await loaded.stop();
    expect(events).toEqual(['opened', 'closed']);

    const waiting = make().app;
    waiting.engine.fastify.register(plugin);
    await expect(waiting.onStart(fail).start()).rejects.toThrow('no migration');
    expect(events).toEqual(['opened', 'closed']);
  });

  it('refuses a not-found handler of its own, and closes the plugins', async () => {
    const { app } = make();
    let closed = false;
    app.engine.fastify.addHook('onClose', () => {
      closed = true;
      return Promise.resolve();
    });
    app.engine.fastify.setNotFoundHandler(() => 'mine');
    await expect(app.start({ host: '127.0.0.1' })).rejects.toThrow(
      /answers unmatched requests itself/,
    );
    expect(closed).toBe(true);
  });
});

describe('Fastify plugins', () => {
  it("apply to the app's routes and 404s, registered before start or in a start hook", async () => {
    const { app } = make();
    const add = (name: string) => () => {
      app.engine.fastify.addHook('onRequest', async (_request, response) => {
        await pause();
        response.header(name, 'yes');
      });
    };
    add('x-before')();
    app.onStart(add('x-start')).get('/', () => 'ok');
    await using client = await testClient(app);
    for (const path of ['/', '/missing']) {
      const { headers } = await client.get(path);
      expect(headers.get('x-before'), path).toBe('yes');
      expect(headers.get('x-start'), path).toBe('yes');
    }
  });

  it('add routes beside the app, with not-found handlers and errors of their own', async () => {
    const { app } = make();
    const { fastify } = app.engine;
    fastify.post('/native', (request) => ({ body: request.body }));
    await fastify.register(
      (scope, _options, done) => {
        scope.setNotFoundHandler(() => 'legacy 404');
        done();
      },
      { prefix: '/legacy' },
    );
    app.get('/', () => 'app');
    await using client = await testClient(app);

    const native = await client.post('/native', { json: { a: 1 } });
    expect(await native.json()).toEqual({ body: { a: 1 } });
    expect(await (await client.get('/legacy/x')).text()).toBe('legacy 404');
    expect(await (await client.get('/')).text()).toBe('app');
  });

  it("have their routes answer before the app's, for the same path too", async () => {
    const { app } = make();
    const { fastify } = app.engine;
    fastify.get('/own', () => 'native');
    fastify.get('/files/*', () => 'native file');
    app
      .get('/own', () => 'app')
      .get('/files/:name', () => 'app file')
      .get('/:page', () => 'app page');
    await using client = await testClient(app);
    const get = async (path: string) => (await client.get(path)).text();
    expect(await get('/own')).toBe('native');
    expect(await get('/files/a')).toBe('native file');
    expect(await get('/other')).toBe('app page');
  });

  it("leave the app a request that a catch-all of theirs would take, when it is one of the app's", async () => {
    const { app } = make();
    app.engine.fastify.get('/*', () => 'static');
    app.get('/items', () => 'items');
    await using client = await testClient(app);
    const get = async (path: string) => (await client.get(path)).text();
    expect(await get('/items')).toBe('items');
    expect(await get('/index.html')).toBe('static');
  });

  it("never run a route of the app's that a hook passed over", async () => {
    const { app } = make();
    app.engine.fastify.addHook('onRequest', (request, response, done) => {
      if (request.url.startsWith('/admin')) response.callNotFound();
      else done();
    });
    const seen: unknown[] = [];
    app
      .get('/admin/users', () => 'secret')
      .onResponse((_call, { status }) => seen.push(status));
    await using client = await testClient(app);
    expect((await client.get('/admin/users')).status).toBe(404);
    expect(seen).toEqual([404]);
  });

  it('keeps the parameters of the call when a hook changes its own', async () => {
    const { app } = make();
    app.engine.fastify.addHook('preHandler', (request, _reply, done) => {
      (request.params as Record<string, unknown>).id = 7;
      done();
    });
    app.get(
      '/users/:id',
      inject([FastifyRequestKey], ({ params }, call) => {
        (params as Record<string, unknown>).id = 8;
        return { id: call.params.id };
      }),
    );
    await using client = await testClient(app);
    expect(await (await client.get('/users/7')).json()).toEqual({ id: '7' });
  });

  it('can answer a request in a hook, so that the app never sees it', async () => {
    const { app } = make();
    let ran = false;
    app.engine.fastify.addHook('onRequest', (_request, response, done) => {
      if (response.request.url === '/healthy') response.send('hook');
      else done();
    });
    app.get('/healthy', () => {
      ran = true;
    });
    await using client = await testClient(app);
    expect(await (await client.get('/healthy')).text()).toBe('hook');
    expect(ran).toBe(false);
  });
});

describe('The types of an app on Fastify', () => {
  it('give route helpers its objects by key, and modules what they take', async () => {
    const admin = (routes: RouteGroup<'/admin/:org'>): void => {
      routes.get(
        '/users/:id',
        inject(
          [FastifyRequestKey, FastifyReplyKey],
          (request, response, { params }) => {
            expectTypeOf(params).toEqualTypeOf<{
              readonly org: string;
              readonly id: string;
            }>();
            expectTypeOf(request).toEqualTypeOf<FastifyRequest>();
            expectTypeOf(response).toEqualTypeOf<FastifyReply>();
            return `${params.org} ${params.id} ${request.method}`;
          },
        ),
      );
    };
    const module =
      (instance: FastifyInstance): Module =>
      (app) => {
        instance.addHook('onRequest', (_request, _reply, done) => {
          done();
        });
        app.group('/admin/:org', admin);
      };
    const { app } = make();
    await using client = await testClient(
      app.install(module(app.engine.fastify)),
    );
    const response = await client.get('/admin/acme/users/7');
    expect(await response.text()).toBe('acme 7 GET');
  });

  it('leave out the options the engine sets', () => {
    expectTypeOf<FastifyEngineOptions>().toHaveProperty('trustProxy');
    expectTypeOf<FastifyEngineOptions>().not.toHaveProperty('bodyLimit');
    expectTypeOf<FastifyEngineOptions>().not.toHaveProperty('http2');
  });
});
