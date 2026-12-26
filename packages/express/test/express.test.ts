import { Agent, get as httpGet } from 'node:http';
import express from 'express';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  inject,
  Application,
  HttpError,
  ValidationError,
  reply,
  respondsItself,
  service,
  type LogFields,
  type Logger,
  type Module,
  type Handler,
  type RouteGroup,
  Token,
} from '@kiotajs/core';
import {
  ExpressResponseKey,
  ExpressEngine,
  ExpressRequestKey,
  middleware,
} from '../src/index.js';
import type { HttpApp } from '@kiotajs/core/engine';
import { TestEngine, testClient, testLogger } from '@kiotajs/testing';
import { key } from '../../core/test/keys.js';

class Greeter {
  constructor(private readonly name: string) {}
  greet(): string {
    return `Hello, ${this.name}!`;
  }
}

const greeter: Module = (app) => {
  app.container.factory(
    Greeter,
    (r) => new Greeter(String(r.get(ExpressRequestKey).params.name)),
    { lifetime: 'scoped' },
  );
  app.get('/hello/:name', ({ scope }) => scope.get(Greeter).greet());
};

/** A logger that keeps the errors it is given. */
function recordErrors(errors: unknown[]): Logger {
  const ignore = (): void => undefined;
  return {
    trace: ignore,
    debug: ignore,
    info: ignore,
    warn: ignore,
    error: (...line: unknown[]) => {
      const [fields] = line as [LogFields];
      errors.push(fields.err);
    },
  };
}

async function serve(app: Application<ExpressEngine>) {
  const { port } = await app.start({ host: '127.0.0.1' });
  return (path: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${String(port)}${path}`, init);
}

describe('ExpressEngine', () => {
  it('serves routes, with the request in the scope', async () => {
    await using app = new Application(new ExpressEngine()).install(greeter);
    const request = await serve(app);

    const response = await request('/hello/kiota');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Hello, kiota!');
  });

  it('sends objects as JSON and parses JSON bodies', async () => {
    await using app = new Application(new ExpressEngine()).post(
      '/echo',
      async ({ readBody }) => ({ received: await readBody((body) => body) }),
    );
    const request = await serve(app);

    const response = await request('/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    });
    expect(response.headers.get('content-type')).toMatch(/application\/json/);
    expect(await response.json()).toEqual({ received: { a: 1 } });
  });

  it("doesn't send X-Powered-By from its own app, and leaves a given app as it is", async () => {
    await using own = new Application(new ExpressEngine()).get('/', () => 'ok');
    const response = await (await serve(own))('/');
    expect(response.headers.has('x-powered-by')).toBe(false);

    await using given = new Application(
      new ExpressEngine({ express: express() }),
    ).get('/', () => 'ok');
    const answer = await (await serve(given))('/');
    expect(answer.headers.get('x-powered-by')).toBe('Express');
  });

  it('sends strings as plain text unless the handler set a type', async () => {
    await using app = new Application(new ExpressEngine())
      .get(
        '/echo/:text',
        inject([ExpressRequestKey], (request) => String(request.params.text)),
      )
      .get(
        '/page',
        inject([ExpressResponseKey], (response) => {
          response.type('html');
          return '<p>hi</p>';
        }),
      );
    const request = await serve(app);

    const echo = await request('/echo/%3Cscript%3E');
    expect(echo.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await echo.text()).toBe('<script>');
    const page = await request('/page');
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
  });

  it('sends bytes as they are: buffers, typed arrays and ArrayBuffers', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5]);
    await using app = new Application(new ExpressEngine())
      .get('/buffer', () => Buffer.from([1, 2]))
      .get('/uint8', () => bytes.subarray(2, 4))
      .get('/array-buffer', () => bytes.buffer)
      .get('/view', () => new DataView(bytes.buffer, 1, 2));
    const request = await serve(app);

    const read = async (path: string) => {
      const response = await request(path);
      expect(response.headers.get('content-type')).toBe(
        'application/octet-stream',
      );
      return [...new Uint8Array(await response.arrayBuffer())];
    };
    expect(await read('/buffer')).toEqual([1, 2]);
    expect(await read('/uint8')).toEqual([2, 3]);
    expect(await read('/array-buffer')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await read('/view')).toEqual([1, 2]);
  });

  it('keeps the status the handler set', async () => {
    await using app = new Application(new ExpressEngine()).post(
      '/things',
      inject([ExpressResponseKey], (response) => {
        response.status(201);
        return { id: 1 };
      }),
    );
    const request = await serve(app);

    const response = await request('/things', { method: 'POST' });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 1 });
  });

  it('lets a handler respond itself, now or later (returning respondsItself)', async () => {
    await using app = new Application(new ExpressEngine())
      .get(
        '/teapot',
        inject([ExpressResponseKey], (response) => {
          response.status(418).send('short and stout');
        }),
      )
      .get(
        '/later',
        inject([ExpressResponseKey], (response) => {
          setTimeout(() => response.status(202).send('done later'), 20);
          return respondsItself;
        }),
      );
    const request = await serve(app);

    const teapot = await request('/teapot');
    expect(teapot.status).toBe(418);
    expect(await teapot.text()).toBe('short and stout');
    const later = await request('/later');
    expect(later.status).toBe(202);
    expect(await later.text()).toBe('done later');
  });

  it('answers 204 for a handler that returns nothing and sends nothing', async () => {
    await using app = new Application(new ExpressEngine())
      .delete('/things/:id', () => undefined)
      .post(
        '/accepted',
        inject([ExpressResponseKey], (response) => {
          response.status(202);
        }),
      );
    const request = await serve(app);

    const deleted = await request('/things/1', { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe('');
    const accepted = await request('/accepted', { method: 'POST' });
    expect(accepted.status).toBe(202);
    expect(await accepted.text()).toBe('');
  });

  it('reports errors after a complete response to the app log, keeping the connection', async () => {
    const errors: unknown[] = [];
    const app = new Application(new ExpressEngine(), {
      log: recordErrors(errors),
    });
    app.container.factory(
      key('tx'),
      () => ({
        [Symbol.dispose]: () => {
          throw new Error('commit failed');
        },
      }),
      { lifetime: 'scoped' },
    );
    app.get('/', ({ scope }) => {
      scope.get(key('tx'));
      return 'ok';
    });
    const request = await serve(app);

    const response = await request('/');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toMatch(/commit failed/);
    expect((await request('/')).status).toBe(200);
    await app.stop();
  });

  it('reports an error no one answered to the app log, and sends a 500', async () => {
    const errors: unknown[] = [];
    const app = new Application(
      new ExpressEngine({ express: express().set('env', 'test') }),
      { log: recordErrors(errors) },
    ).get('/', () => {
      throw new Error('boom');
    });
    const request = await serve(app);

    const response = await request('/');
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    // No detail: the message and stack are the server's, not the client's.
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toMatch(/boom/);
    await app.stop();
  });

  it('answers a server error with its own 5xx status, headers and exposed message', async () => {
    const errors: unknown[] = [];
    const app = new Application(new ExpressEngine(), {
      log: recordErrors(errors),
    }).get('/', () => {
      throw Object.assign(new Error('Try again in a minute'), {
        status: 503,
        expose: true,
        headers: { 'retry-after': '60' },
      });
    });
    const request = await serve(app);

    const response = await request('/');
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await response.json()).toMatchObject({
      status: 503,
      detail: 'Try again in a minute',
    });
    expect(errors).toHaveLength(1);
    await app.stop();
  });

  it('can be stopped twice and started again', async () => {
    const engine = new ExpressEngine();
    const answer = (text: string): HttpApp => ({
      match: () => ({ params: {} }),
      handle: ({ response }) => {
        (response as express.Response).send(text);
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

  it('answers HttpErrors and unmatched requests with problem details', async () => {
    await using app = new Application(new ExpressEngine()).get(
      '/users/:id',
      inject([ExpressRequestKey], (request) => {
        throw new HttpError(404, `No user ${String(request.params.id)}`);
      }),
    );
    const request = await serve(app);

    const missing = await request('/users/7');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    expect(await missing.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'No user 7',
    });
    const unmatched = await request('/nowhere', { method: 'POST' });
    expect(unmatched.status).toBe(404);
    expect(await unmatched.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
    });
  });

  it('sends replies with their status and headers', async () => {
    await using app = new Application(new ExpressEngine())
      .post('/users', () => reply(201, { id: 7 }, { location: '/users/7' }))
      .delete('/users/7', () => reply(204));
    const request = await serve(app);

    const created = await request('/users', { method: 'POST' });
    expect(created.status).toBe(201);
    expect(created.headers.get('location')).toBe('/users/7');
    expect(await created.json()).toEqual({ id: 7 });
    const deleted = await request('/users/7', { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe('');
  });

  it('resolves handler classes and runs group interceptors', async () => {
    class MeHandler implements Handler {
      constructor(private readonly user: string) {}
      handle(): unknown {
        return { user: this.user };
      }
    }
    await using app = new Application(new ExpressEngine()).group(
      '/api',
      (api) => {
        api
          .intercept((call, next) => {
            if (call.scope.get(ExpressRequestKey).get('x-user') === undefined) {
              throw new HttpError(401);
            }
            return next.handle(call);
          })
          .get('/me', service(MeHandler));
      },
    );
    app.container.factory(
      MeHandler,
      (r) => new MeHandler(r.get(ExpressRequestKey).get('x-user') ?? ''),
      { lifetime: 'scoped' },
    );
    const request = await serve(app);

    expect((await request('/api/me')).status).toBe(401);
    const me = await request('/api/me', { headers: { 'x-user': 'ada' } });
    expect(await me.json()).toEqual({ user: 'ada' });
  });

  it('validates JSON bodies with call.readBody', async () => {
    const parseUser = (body: unknown): { name: string } => {
      if (
        typeof body !== 'object' ||
        body === null ||
        typeof (body as { name?: unknown }).name !== 'string'
      ) {
        throw new ValidationError('name must be a string');
      }
      return body as { name: string };
    };
    await using app = new Application(new ExpressEngine()).post(
      '/users',
      async (call) => reply(201, await call.readBody(parseUser)),
    );
    const request = await serve(app);
    const post = (body: string) =>
      request('/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });

    const created = await post('{"name":"Ada"}');
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ name: 'Ada' });
    const invalid = await post('{"name":7}');
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      errors: [{ message: 'name must be a string', path: [] }],
    });
    // No body at all is invalid too, rather than a crash.
    expect((await request('/users', { method: 'POST' })).status).toBe(400);
  });

  it('answers OPTIONS with the allowed methods', async () => {
    await using app = new Application(new ExpressEngine())
      .get('/users', () => [])
      .post('/users', () => reply(201));
    const request = await serve(app);

    const options = await request('/users', { method: 'OPTIONS' });
    expect(options.status).toBe(204);
    expect(options.headers.get('allow')).toBe('GET, HEAD, POST');
  });

  it('runs middleware added after start before the 404', async () => {
    const engine = new ExpressEngine();
    await using app = new Application(engine).get('/', () => 'home');
    const request = await serve(app);
    engine.express.get('/health', (_req, res) => {
      res.send('ok');
    });

    expect(await (await request('/health')).text()).toBe('ok');
    expect((await request('/nowhere')).status).toBe(404);
  });

  it('cuts the connection when an HttpError comes after the response began', async () => {
    const errors: unknown[] = [];
    await using app = new Application(new ExpressEngine(), {
      log: recordErrors(errors),
    }).get(
      '/',
      inject([ExpressResponseKey], (response) => {
        response.write('partial');
        throw new HttpError(404);
      }),
    );
    const request = await serve(app);

    const response = await request('/');
    await expect(response.text()).rejects.toThrow();
  });

  it('stops within the timeout, closing connections of requests still running', async () => {
    let release: (() => void) | undefined;
    const app = new Application(new ExpressEngine()).get(
      '/slow',
      () =>
        new Promise<string>((resolve) => {
          release = () => {
            resolve('late');
          };
        }),
    );
    const request = await serve(app);
    const slow = request('/slow');
    await vi.waitFor(() => {
      expect(release).toBeDefined();
    });

    // Attach the handler before stopping: the request can fail before
    // stop() resolves (it does on Deno), and would otherwise be unhandled.
    const failed = expect(slow).rejects.toThrow();
    const started = performance.now();
    await app.stop({ timeout: 50 });
    expect(performance.now() - started).toBeLessThan(1_000);
    await failed;
    release?.();
  });

  it('waits for requests in flight without a timeout', async () => {
    let release: (() => void) | undefined;
    const app = new Application(new ExpressEngine()).get(
      '/slow',
      () =>
        new Promise<string>((resolve) => {
          release = () => {
            resolve('done');
          };
        }),
    );
    const request = await serve(app);
    const slow = request('/slow');
    await vi.waitFor(() => {
      expect(release).toBeDefined();
    });

    const stopping = app.stop();
    release?.();
    await stopping;
    expect(await (await slow).text()).toBe('done');
  });

  it('answers client errors as problem details, and passes other errors to Express', async () => {
    const errors: unknown[] = [];
    const engine = new ExpressEngine({ express: express().set('env', 'test') });
    await using app = new Application(engine, { log: recordErrors(errors) })
      .get('/missing', () => {
        throw Object.assign(new Error('Not here'), { status: 404 });
      })
      .get('/shown', () => {
        throw Object.assign(new Error('Too many'), {
          statusCode: 429,
          expose: true,
        });
      })
      .get('/broken', () => {
        throw new Error('boom');
      });
    const request = await serve(app);

    const missing = await request('/missing');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    // Not marked `expose`: the message stays on the server.
    expect(await missing.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
    });
    expect(await (await request('/shown')).json()).toMatchObject({
      status: 429,
      detail: 'Too many',
    });
    expect((await request('/broken')).status).toBe(500);
    await vi.waitFor(() => {
      expect(errors).toHaveLength(1);
    });
    expect(String(errors[0])).toMatch(/boom/);
  });

  it('answers client errors as problem details, without logging them', async () => {
    const errors: unknown[] = [];
    await using app = new Application(new ExpressEngine(), {
      log: recordErrors(errors),
    })
      .post('/echo', (call) => call.readBody((body) => body))
      .get('/users/:id', (call) => call.params);
    const request = await serve(app);

    const malformed = await request('/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    expect(await malformed.json()).toMatchObject({
      title: 'Bad Request',
      status: 400,
      detail: expect.stringMatching(/JSON/) as unknown,
    });
    const badEscape = await request('/users/%E0%A4%A');
    expect(badEscape.status).toBe(400);
    expect(await badEscape.json()).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'The path has a malformed escape.',
    });
    expect(errors).toEqual([]);
  });

  it('leaves client errors to an error handler added to the Express app', async () => {
    const engine = new ExpressEngine();
    await using app = new Application(engine).get('/missing', () => {
      throw Object.assign(new Error('Not here'), { status: 404 });
    });
    const request = await serve(app);
    // Express tells error handlers by their four parameters.
    const handler: express.ErrorRequestHandler = (
      error: Error,
      _req,
      res,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next,
    ) => {
      res.status(404).json({ error: error.message });
    };
    engine.express.use(handler);

    expect(await (await request('/missing')).json()).toEqual({
      error: 'Not here',
    });
  });

  it("closes keep-alive connections on stop, so clients can't hold it open", async () => {
    let release: (() => void) | undefined;
    const app = new Application(new ExpressEngine())
      .get(
        '/slow',
        () =>
          new Promise<string>((resolve) => {
            release = () => {
              resolve('done');
            };
          }),
      )
      .get('/fast', () => 'ok');
    const { port } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const get = (path: string) =>
      new Promise<{ body: string; connection: string | undefined }>(
        (resolve, reject) => {
          httpGet(
            `http://127.0.0.1:${String(port)}${path}`,
            { agent },
            (response) => {
              let body = '';
              response.on('data', (chunk: Buffer) => (body += String(chunk)));
              response.on('end', () => {
                resolve({ body, connection: response.headers.connection });
              });
            },
          ).on('error', reject);
        },
      );
    try {
      expect((await get('/fast')).connection).toBe('keep-alive');
      const slow = get('/slow');
      await vi.waitFor(() => {
        expect(release).toBeDefined();
      });

      const started = performance.now();
      const stopping = app.stop();
      release?.();
      expect(await slow).toEqual({ body: 'done', connection: 'close' });
      await stopping;
      // Well under Node's 5 second keep-alive timeout.
      expect(performance.now() - started).toBeLessThan(1_000);
    } finally {
      agent.destroy();
    }
  });

  it('closes the connection of a response already begun once it ends', async () => {
    let finish: (() => void) | undefined;
    const app = new Application(new ExpressEngine()).get(
      '/stream',
      inject([ExpressResponseKey], (response) => {
        response.write('a');
        finish = () => {
          response.end('b');
        };
      }),
    );
    const { port } = await app.start({ host: '127.0.0.1' });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const body = new Promise<string>((resolve, reject) => {
        httpGet(
          `http://127.0.0.1:${String(port)}/stream`,
          { agent },
          (response) => {
            let text = '';
            response.on('data', (chunk: Buffer) => (text += String(chunk)));
            response.on('end', () => {
              resolve(text);
            });
          },
        ).on('error', reject);
      });
      await vi.waitFor(() => {
        expect(finish).toBeDefined();
      });

      const started = performance.now();
      const stopping = app.stop();
      finish?.();
      expect(await body).toBe('ab');
      await stopping;
      expect(performance.now() - started).toBeLessThan(1_000);
    } finally {
      agent.destroy();
    }
  });

  it('serves the Express app it is given, keeping its middleware', async () => {
    const app = express().use((_req, res, next) => {
      res.set('x-powered-by-kiota', 'yes');
      next();
    });
    await using application = new Application(
      new ExpressEngine({ express: app }),
    ).get('/', () => 'ok');
    const request = await serve(application);

    const response = await request('/');
    expect(response.headers.get('x-powered-by-kiota')).toBe('yes');
    expect(await response.text()).toBe('ok');
  });

  it('logs a server error an exception handler answered, once', async () => {
    const errors: unknown[] = [];
    const error = new Error('db down');
    await using app = new Application(new ExpressEngine(), {
      log: recordErrors(errors),
    })
      .exception(Error, 500)
      .get('/', () => {
        throw error;
      });
    const response = await (await serve(app))('/');

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty('detail');
    expect(errors).toEqual([error]);
  });

  it('sends the headers of an HttpError', async () => {
    await using app = new Application(new ExpressEngine()).get('/', () => {
      throw new HttpError(429, 'Slow down', {
        headers: { 'retry-after': '120' },
      });
    });
    const response = await (await serve(app))('/');

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(response.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
  });

  it('disposes request scopes after responding, and the container on stop', async () => {
    const events: string[] = [];
    const app = new Application(new ExpressEngine());
    app.container
      .factory(
        key('db'),
        () => ({ [Symbol.dispose]: () => events.push('db closed') }),
        { lifetime: 'singleton' },
      )
      .factory(
        key('tx'),
        (r) => {
          r.get(key('db'));
          return { [Symbol.dispose]: () => events.push('tx closed') };
        },
        { lifetime: 'scoped' },
      );
    app.get('/', ({ scope }) => {
      scope.get(key('tx'));
      return 'done';
    });
    const request = await serve(app);

    expect(await (await request('/')).text()).toBe('done');
    expect(events).toEqual(['tx closed']);
    await app.stop();
    expect(events).toEqual(['tx closed', 'db closed']);
    await expect(request('/')).rejects.toThrow();
  });

  it('rejects start when the port is taken, and stops the app', async () => {
    await using first = new Application(new ExpressEngine());
    const { port } = await first.start({ host: '127.0.0.1' });
    const second = new Application(new ExpressEngine());

    // The code, not the message: Bun words the message differently.
    await expect(
      second.start({ port, host: '127.0.0.1' }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});

describe('ExpressEngine request view', () => {
  it('gives the call the method, path, params, query and headers', async () => {
    const app = new Application(
      new ExpressEngine({ express: express().set('env', 'test') }),
    ).get('/users/:id', ({ method, path, params, query, headers }) => ({
      method,
      path,
      params,
      tags: query.getAll('tag'),
      user: headers.get('X-User'),
    }));
    await using client = await testClient(app);

    const response = await client.get('/users/7?tag=a&tag=b', {
      headers: { 'x-user': 'ada' },
    });
    expect(await response.json()).toEqual({
      method: 'GET',
      path: '/users/7',
      params: { id: '7' },
      tags: ['a', 'b'],
      user: 'ada',
    });
  });

  it('joins a wildcard parameter with slashes', async () => {
    const app = new Application(
      new ExpressEngine({ express: express().set('env', 'test') }),
    ).get('/files/*rest', (call) => call.params.rest);
    await using client = await testClient(app);

    expect(await (await client.get('/files/a/b/c.txt')).text()).toBe(
      'a/b/c.txt',
    );
  });

  it('reports the status Express sent to onResponse hooks', async () => {
    const statuses: (number | undefined)[] = [];
    const app = new Application(
      new ExpressEngine({ express: express().set('env', 'test') }),
    )
      .onResponse((_call, { status }) => {
        statuses.push(status);
      })
      .get('/made', () => reply(201, { ok: true }))
      .get(
        '/self',
        inject([ExpressResponseKey], (response) => {
          response.status(202).send('accepted');
        }),
      );
    await using client = await testClient(app);

    await client.get('/made');
    await client.get('/self');
    await client.get('/missing');
    expect(statuses).toEqual([201, 202, 404]);
  });

  it('reads an unmatched request, which has no params', async () => {
    const seen: unknown[] = [];
    const errors: unknown[] = [];
    const app = new Application(
      new ExpressEngine({ express: express().set('env', 'test') }),
      { log: recordErrors(errors) },
    ).onResponse(({ method, path, params, query }) => {
      seen.push([method, path, params, query.get('q')]);
    });
    await using client = await testClient(app);

    expect((await client.get('/missing?q=1')).status).toBe(404);
    expect(errors).toEqual([]);
    expect(seen).toEqual([['GET', '/missing', {}, '1']]);
  });
});

describe('Handlers that respond later', () => {
  const quiet = () => express().set('env', 'test');

  it('keep the request scope open until the response is sent', async () => {
    const Tx = new Token<{ closed: boolean }>('Tx');
    const app = new Application(new ExpressEngine({ express: quiet() })).get(
      '/',
      inject([ExpressResponseKey], (response, { scope }) => {
        const tx = scope.get(Tx);
        setTimeout(() => response.send(`closed=${String(tx.closed)}`), 10);
        return respondsItself;
      }),
    );
    app.container.factory(Tx, () => ({ closed: false }), {
      lifetime: 'scoped',
      dispose: (tx) => {
        tx.closed = true;
      },
    });
    await using client = await testClient(app);

    expect(await (await client.get('/')).text()).toBe('closed=false');
  });

  it('give onResponse hooks the status they sent, and the time it took', async () => {
    const seen: { status: number | undefined; duration: number }[] = [];
    const app = new Application(new ExpressEngine({ express: quiet() }))
      .onResponse((_call, { status, duration }) => {
        seen.push({ status, duration });
      })
      .get(
        '/',
        inject([ExpressResponseKey], (response) => {
          setTimeout(() => response.status(404).send('late'), 20);
          return respondsItself;
        }),
      );
    await using client = await testClient(app);

    await client.get('/');
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]?.status).toBe(404);
    expect(seen[0]?.duration).toBeGreaterThanOrEqual(15);
  });

  it('are not cut by a failing onResponse hook', async () => {
    const errors: unknown[] = [];
    const app = new Application(new ExpressEngine({ express: quiet() }), {
      log: recordErrors(errors),
    })
      .onResponse(() => {
        throw new Error('hook failed');
      })
      .get(
        '/',
        inject([ExpressResponseKey], (response) => {
          response.status(200).write('part1-');
          setTimeout(() => response.end('part2'), 20);
        }),
      );
    await using client = await testClient(app);

    expect(await (await client.get('/')).text()).toBe('part1-part2');
    await vi.waitFor(() => {
      expect(errors).toEqual([new Error('hook failed')]);
    });
  });

  it('release the scope when the client goes away', async () => {
    let disposed = false;
    const Tx = new Token<object>('Tx');
    const app = new Application(new ExpressEngine({ express: quiet() })).get(
      '/',
      ({ scope }) => {
        scope.get(Tx); // and never respond
      },
    );
    app.container.factory(Tx, () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        disposed = true;
      },
    });
    await using client = await testClient(app);

    const aborted = new AbortController();
    const request = client.get('/', { signal: aborted.signal });
    await new Promise((resolve) => setTimeout(resolve, 20));
    aborted.abort();
    await request.catch(() => undefined);
    await vi.waitFor(() => {
      expect(disposed).toBe(true);
    });
  });
});

describe('Modules and route helpers', () => {
  it("get Express's objects by key, with their types", async () => {
    function shops(routes: RouteGroup<'/admin/shops/:shopId'>): void {
      routes.get(
        '/',
        inject([ExpressRequestKey], (request, { params }) => {
          expectTypeOf(request).toEqualTypeOf<express.Request>();
          return { shop: params.shopId };
        }),
      );
    }
    const app = new Application(new ExpressEngine()).group(
      '/admin/shops/:shopId',
      shops,
    );
    await using client = await testClient(app);
    expect(await (await client.get('/admin/shops/s1')).json()).toEqual({
      shop: 's1',
    });
  });

  it('take the Express app as an argument, to add middleware', async () => {
    const poweredBy =
      (base: express.Express): Module =>
      (app) => {
        base.use((_request, response, next) => {
          response.set('x-module', 'yes');
          next();
        });
        app.get('/', () => 'ok');
      };
    const app = new Application(new ExpressEngine());
    expectTypeOf(app.engine).toEqualTypeOf<ExpressEngine>();
    app.install(poweredBy(app.engine.express));
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(response.headers.get('x-module')).toBe('yes');
  });

  it('runs middleware a start hook adds before every route', async () => {
    const engine = new ExpressEngine({ express: express() });
    const app = new Application(engine)
      .get('/', () => 'ok')
      .onStart(() => {
        engine.express.use((_request, response, next) => {
          response.set('x-started', 'yes');
          next();
        });
      });
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(await response.text()).toBe('ok');
    expect(response.headers.get('x-started')).toBe('yes');
  });

  it('lets middleware added after start see OPTIONS requests', async () => {
    const engine = new ExpressEngine();
    const app = new Application(engine).get('/a', () => 'a');
    await using client = await testClient(app);
    engine.express.use((request, response, next) => {
      if (request.method !== 'OPTIONS') {
        next();
        return;
      }
      response.status(204).set('x-late', 'yes').end();
    });
    const response = await client.request('/a', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('x-late')).toBe('yes');
  });

  it.each(['case sensitive routing', 'strict routing'])(
    'matches its own routes the same in an app with %s',
    async (setting) => {
      const base = express().enable(setting);
      base.get('/Own', (_req, res) => {
        res.send('own');
      });
      const app = new Application(new ExpressEngine({ express: base })).get(
        '/Users',
        () => 'users',
      );
      await using client = await testClient(app);
      expect((await client.get('/users/')).status).toBe(200);
      expect((await client.get('/Own')).status).toBe(200);
      const own = await client.get('/own/');
      expect(own.status).toBe(404);
    },
  );

  it('never runs a route that middleware passed over', async () => {
    const base = express();
    base.use('/admin', (_req, _res, next) => {
      next('router');
    });
    const seen: unknown[] = [];
    const app = new Application(new ExpressEngine({ express: base }))
      .get('/admin/users', () => 'secret')
      .onResponse((_call, { status }) => seen.push(status));
    await using client = await testClient(app);
    expect((await client.get('/admin/users')).status).toBe(404);
    expect((await client.post('/admin/users')).status).toBe(405);
    expect(seen).toEqual([404, 405]);
  });

  it('runs a route once when an error handler answers nothing', async () => {
    let runs = 0;
    const engine = new ExpressEngine();
    const app = new Application(engine, { log: testLogger() })
      .get('/', () => {
        runs += 1;
        throw new Error('broken');
      })
      .onReady(() => {
        const ignore: express.ErrorRequestHandler = (
          _error,
          _req,
          _res,
          next,
        ) => {
          next();
        };
        engine.express.use(ignore);
      });
    await using client = await testClient(app);
    expect((await client.get('/')).status).toBe(404);
    expect(runs).toBe(1);
  });

  it("leaves OPTIONS to Express for the Express app's own routes", async () => {
    const base = express();
    base.get('/own', (_req, res) => {
      res.send('own');
    });
    const app = new Application(new ExpressEngine({ express: base })).get(
      '/ours',
      () => 'ours',
    );
    await using client = await testClient(app);
    const own = await client.request('/own', { method: 'OPTIONS' });
    expect(own.headers.get('allow')).toBe('GET, HEAD');
    const ours = await client.request('/ours', { method: 'OPTIONS' });
    expect(ours.status).toBe(204);
  });

  it('fail to start on another engine, before anything is built', async () => {
    const connect = vi.fn(() => ({}));
    const app = new Application(new TestEngine()).get(
      '/',
      inject([ExpressRequestKey], (request) => request.ip),
    );
    app.container.factory(new Token('db'), connect);
    await expect(app.start()).rejects.toThrow(
      'Routes use services that are not registered: Token(express.Request).',
    );
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('call.setHeader on Express', () => {
  it('sends it on errors, and keeps a header the handler set itself', async () => {
    const app = new Application(new ExpressEngine())
      .intercept((call, next) => {
        call.setHeader('cache-control', 'no-store');
        return next.handle(call);
      })
      .get(
        '/own',
        inject([ExpressResponseKey], (response) => {
          response.set('Cache-Control', 'max-age=60');
          return { ok: true };
        }),
      )
      .get('/fail', () => {
        throw new HttpError(409);
      });
    await using client = await testClient(app);

    const own = await client.get('/own');
    expect(own.headers.get('cache-control')).toBe('max-age=60');
    const failed = await client.get('/fail');
    expect(failed.status).toBe(409);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    const missing = await client.get('/nowhere');
    expect(missing.headers.get('cache-control')).toBe('no-store');
  });
});

describe("Express's own parameters", () => {
  it('are a copy, which middleware may change', async () => {
    const app = new Application(new ExpressEngine(), {
      config: {},
      log: testLogger(),
    });
    app.get(
      '/users/:id',
      {
        interceptors: [
          middleware((request, _response, next) => {
            (request.params as Record<string, unknown>).id = 7;
            next();
          }),
        ],
      },
      ({ params }) => ({ id: params.id }),
    );
    await using client = await testClient(app);
    expect(await (await client.get('/users/7')).json()).toEqual({ id: '7' });
  });
});
