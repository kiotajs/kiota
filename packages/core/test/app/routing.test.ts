import { Readable, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  inject,
  Application,
  ApplicationError,
  HttpError,
  Token,
  reply,
  type Call,
  service,
  type Interceptor,
  type InterceptorFunction,
  type Handler,
} from '../../src/index.js';
import type { TestRequest } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';
import { key } from '../keys.js';
import { TestRequestKey } from '@kiotajs/testing';

class PassThroughOnly extends Writable {
  override _write(_chunk: unknown, _encoding: string, done: () => void): void {
    done();
  }
}

class Repository {
  find(id: string): string {
    return `user ${id}`;
  }
}

describe('Handlers and interceptors as services', () => {
  it('resolves a handler class from the request scope', async () => {
    const engine = new FakeEngine();
    const built: unknown[] = [];
    class UserHandler implements Handler {
      constructor(
        private readonly users: Repository,
        private readonly request: TestRequest,
      ) {
        built.push(this);
      }
      handle(): string {
        return this.users.find(this.request.url);
      }
    }
    await using app = new Application(engine).get('/7', service(UserHandler));
    app.container
      .class(Repository, { lifetime: 'singleton' })
      .factory(
        UserHandler,
        (r) => new UserHandler(r.get(Repository), r.get(engine.requestKey)),
        { lifetime: 'scoped' },
      );
    await app.start();

    expect((await engine.send('GET', '/7')).body).toBe('user /7');
    await engine.send('GET', '/7');
    expect(built).toHaveLength(2);
  });

  it('resolves handlers and interceptors registered under tokens', async () => {
    const engine = new FakeEngine();
    const HelloHandler = new Token<Handler>('HelloHandler');
    const Shout = new Token<Interceptor>('Shout');
    await using app = new Application(engine).get(
      '/',
      { interceptors: [service(Shout)] },
      service(HelloHandler),
    );
    app.container.value(HelloHandler, { handle: () => 'hello' }).value(Shout, {
      intercept: async (call, next) =>
        String(await next.handle(call)).toUpperCase(),
    });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('HELLO');
  });

  it('resolves an interceptor class from the request scope', async () => {
    const engine = new FakeEngine();
    class Auth implements Interceptor {
      intercept(call: Call, next: Handler): unknown {
        return next.handle(call);
      }
    }
    class Deny implements Interceptor {
      intercept(): unknown {
        throw new HttpError(401);
      }
    }
    await using app = new Application(engine)
      .intercept(service(Auth))
      .get('/open', () => 'ok')
      .get('/closed', { interceptors: [service(Deny)] }, () => 'secret');
    app.container
      .class(Auth, { lifetime: 'scoped' })
      .class(Deny, { lifetime: 'scoped' });
    await app.start();

    expect((await engine.send('GET', '/open')).body).toBe('ok');
    expect((await engine.send('GET', '/closed')).status).toBe(401);
  });

  it('fails to start when a route uses a service that is not registered', async () => {
    const engine = new FakeEngine();
    class Missing implements Handler {
      handle(): unknown {
        return undefined;
      }
    }
    class AlsoMissing implements Interceptor {
      intercept(): unknown {
        return undefined;
      }
    }
    const app = new Application(engine)
      .get('/', service(Missing))
      .get(
        '/token',
        { interceptors: [service(AlsoMissing)] },
        service(key<Handler>('missing-handler')),
      );

    await expect(app.start()).rejects.toThrow(
      new ApplicationError(
        `Routes use services that are not registered:\n  - Missing, for GET /\n  - Token(missing-handler), for GET /token\n  - AlsoMissing, for GET /token\nRegister each in the container. If an interceptor gives one to the request's scope (scope.value), declare its key with declareScopeValue where you add the interceptor.`,
      ),
    );
    expect(engine.events).toEqual([]);
  });
});

describe('Route interceptors and groups', () => {
  const tag =
    (name: string, order: string[]): InterceptorFunction =>
    (call, next) => {
      order.push(name);
      return next.handle(call);
    };

  it('runs the app, group and route interceptors, outermost first', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    await using app = new Application(engine)
      .intercept(tag('app', order))
      .group('/api', (api) => {
        api
          .get('/users', { interceptors: [tag('route', order)] }, () => 'users')
          .group('/admin', (admin) => {
            admin.intercept(tag('admin', order)).get('/', () => 'admin');
          })
          // Added after the routes, it still applies to them.
          .intercept(tag('api', order));
      })
      .get('/', () => 'home');
    await app.start();

    expect(app.routes().map((r) => r.path)).toEqual([
      '/api/users',
      '/api/admin',
      '/',
    ]);
    await engine.send('GET', '/api/users');
    expect(order).toEqual(['app', 'api', 'route']);
    order.length = 0;
    await engine.send('GET', '/api/admin');
    expect(order).toEqual(['app', 'api', 'admin']);
    order.length = 0;
    await engine.send('GET', '/');
    expect(order).toEqual(['app']);
  });

  it('joins prefixes and paths with one slash', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).group('/v1/', (v1) => {
      v1.get('/', () => 'root').get('items', () => 'items');
    });
    await app.start();

    expect(app.routes().map((r) => r.path)).toEqual(['/v1', '/v1/items']);
  });

  it('refuses groups once started', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    let late: (() => void) | undefined;
    app.group('/g', (group) => {
      late = () => group.get('/', () => 'late');
    });
    await app.start();

    expect(late).toThrow('Cannot add a route: the application is started.');
    expect(() => app.group('/h', () => undefined)).toThrow(ApplicationError);
  });

  it('shows a group nothing beyond Routes', () => {
    const app = new Application(new FakeEngine());
    let keys: string[] = [];
    app.group('/g', (group) => {
      keys = Object.keys(group);
      expect('chain' in group).toBe(false);
    });

    // `prefix` is part of `Routes`.
    expect(keys).toEqual(['prefix']);
  });
});

describe('Replies and HTTP errors', () => {
  it('sends a reply with its status and headers', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .post('/', () => reply(201, { id: 7 }, { location: '/7' }))
      .delete('/', () => reply(204));
    await app.start();

    expect(await engine.send('POST', '/')).toEqual({
      sent: true,
      status: 201,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        location: '/7',
      },
      body: { id: 7 },
    });
    expect(await engine.send('DELETE', '/')).toEqual({
      sent: true,
      status: 204,
      headers: {},
      body: undefined,
    });
  });

  it('answers an HttpError with problem details', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/', () => {
        throw new HttpError(422, 'Name is required', {
          extensions: { errors: [{ field: 'name' }] },
        });
      })
      .get('/teapot', () => {
        throw new HttpError(418, undefined, { title: 'Teapot' });
      });
    await app.start();

    expect(await engine.send('GET', '/')).toEqual({
      sent: true,
      status: 422,
      headers: { 'content-type': 'application/problem+json; charset=utf-8' },
      body: {
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        detail: 'Name is required',
        errors: [{ field: 'name' }],
      },
    });
    expect((await engine.send('GET', '/teapot')).body).toEqual({
      type: 'about:blank',
      title: 'Teapot',
      status: 418,
    });
  });

  it("sends an HttpError's type, which extensions can't replace", () => {
    const type = 'https://example.com/problems/out-of-stock';
    const error = new HttpError(409, 'Sold out', {
      type,
      extensions: { type: 'other', sku: 'tea' },
    });
    expect(error.type).toBe(type);
    expect(error.toReply().body).toEqual({
      type,
      title: 'Conflict',
      status: 409,
      detail: 'Sold out',
      sku: 'tea',
    });
  });

  it.each<[string, () => unknown]>([
    ['a Node.js stream', () => Readable.from(['a', 'b'])],
    ['a web stream', () => new Blob(['ab']).stream()],
    ['a Blob', () => new Blob(['ab'])],
    ['a reply holding one', () => reply(200, Readable.from(['ab']))],
  ])('sends %s as what it holds', async (_name, make) => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', make);
    await app.start();
    expect(await engine.send('GET', '/')).toMatchObject({
      headers: { 'content-type': 'application/octet-stream' },
      body: new TextEncoder().encode('ab'),
    });
  });

  it("refuses a stream that can't be read, such as what pipe() returns", async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/', () => Readable.from(['a']).pipe(new PassThroughOnly()))
      .exception(ApplicationError, (error) => reply(500, error.message));
    await app.start();
    expect((await engine.send('GET', '/')).body).toMatch(
      /return `respondsItself` after piping/,
    );
  });

  it('lets interceptors see and replace an HttpError', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept(async (call, next) => {
        try {
          return await next.handle(call);
        } catch (error) {
          if (error instanceof HttpError && error.status === 404) {
            return reply(404, 'nothing here');
          }
          throw error;
        }
      })
      .get('/', () => {
        throw new HttpError(404);
      });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('nothing here');
    expect((await engine.send('GET', '/elsewhere')).body).toBe('nothing here');
  });

  it('answers unmatched requests with a 404, through the app interceptors only', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    await using app = new Application(engine)
      .intercept((call, next) => {
        order.push('app');
        return next.handle(call);
      })
      .group('/api', (api) => {
        api.intercept((call, next) => {
          order.push('api');
          return next.handle(call);
        });
      });
    await app.start();

    expect(await engine.send('GET', '/api/nope')).toEqual({
      sent: true,
      status: 404,
      headers: { 'content-type': 'application/problem+json; charset=utf-8' },
      body: { type: 'about:blank', title: 'Not Found', status: 404 },
    });
    expect(order).toEqual(['app']);
  });

  it('leaves other errors to the engine', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', () => {
      throw new Error('boom');
    });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('boom');
  });
});

describe('Handler and interceptor targets', () => {
  it('resolves services whose handle and intercept are fields', async () => {
    const engine = new FakeEngine();
    class FieldHandler {
      handle = (): string => 'field';
    }
    class FieldInterceptor {
      intercept = async (call: Call, next: Handler): Promise<unknown> =>
        `<${String(await next.handle(call))}>`;
    }
    await using app = new Application(engine).get(
      '/',
      { interceptors: [service(FieldInterceptor)] },
      service(FieldHandler),
    );
    app.container
      .class(FieldHandler, { lifetime: 'scoped' })
      .class(FieldInterceptor, { lifetime: 'scoped' });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('<field>');
  });

  it('calls a function with a handle method as a function', async () => {
    const engine = new FakeEngine();
    function legacy(): string {
      return 'called';
    }
    (legacy.prototype as Record<string, unknown>).handle = (): string =>
      'resolved';
    await using app = new Application(engine).get('/', legacy);
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('called');
  });

  it('uses handler and interceptor objects as they are', async () => {
    const engine = new FakeEngine();
    const prefix: Interceptor = {
      async intercept(call, next) {
        return `> ${String(await next.handle(call))}`;
      },
    };
    await using app = new Application(engine)
      .intercept(prefix)
      .get('/', { handle: () => 'object' });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('> object');
  });

  it('passes the call given to next.handle on to the handler', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => next.handle({ ...call, method: 'READ' }))
      .get('/a', ({ method, path }) => `${method} ${path}`);
    await app.start();

    expect((await engine.send('GET', '/a')).body).toBe('READ /a');
  });

  it('lets a test call an interceptor with a stub next', async () => {
    class Shout implements Interceptor {
      async intercept(call: Call, next: Handler): Promise<string> {
        return String(await next.handle(call)).toUpperCase();
      }
    }
    const call = {} as Call;
    expect(await new Shout().intercept(call, { handle: () => 'hi' })).toBe(
      'HI',
    );
  });

  it('refuses a key that is not wrapped in service()', () => {
    const app = new Application(new FakeEngine());
    const handler = key('UserHandler');
    const route = app as unknown as {
      get(path: string, handler: unknown): unknown;
      intercept(interceptor: unknown): unknown;
    };

    expect(() => route.get('/', handler)).toThrow(
      new ApplicationError(
        'A handler must be a function, an object with a handle() method, or service(key). To route to the service Token(UserHandler), pass service(key).',
      ),
    );
    expect(() => route.intercept(key('auth'))).toThrow(
      new ApplicationError(
        'An interceptor must be a function, an object with an intercept() method, or service(key). To route to the service Token(auth), pass service(key).',
      ),
    );
    expect(() => route.get('/', { interceptors: () => 'x' })).toThrow(
      ApplicationError,
    );
  });

  it('passes the current call on when next.handle gets none (plain JavaScript)', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((_call, next) => (next.handle as () => unknown)())
      .get(
        '/',
        inject([TestRequestKey], (request) => request.url),
      );
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('/');
  });

  it('fails to start when an app interceptor service is missing, with no routes', async () => {
    class Missing implements Interceptor {
      intercept(): unknown {
        return undefined;
      }
    }
    const engine = new FakeEngine();
    const app = new Application(engine).intercept(service(Missing));

    await expect(app.start()).rejects.toThrow(
      new ApplicationError(
        `Routes use services that are not registered:\n  - Missing, for an interceptor of the app\nRegister each in the container. If an interceptor gives one to the request's scope (scope.value), declare its key with declareScopeValue where you add the interceptor.`,
      ),
    );
    expect(engine.events).toEqual([]);
  });

  it('fails to start when a service is not registered', async () => {
    class FieldHandler implements Handler {
      handle = (): string => 'field';
    }
    const app = new Application(new FakeEngine()).get(
      '/',
      service(FieldHandler),
    );

    await expect(app.start()).rejects.toThrow(
      new ApplicationError(
        `Routes use services that are not registered:\n  - FieldHandler, for GET /\nRegister each in the container. If an interceptor gives one to the request's scope (scope.value), declare its key with declareScopeValue where you add the interceptor.`,
      ),
    );
  });

  it('type-checks service() against what the route needs', () => {
    class NotAHandler {
      run(): string {
        return 'no';
      }
    }
    const app = new Application(new FakeEngine());
    // @ts-expect-error A class is not a handler function: wrap it in service().
    expect(() => app.get('/', NotAHandler)).not.toThrow();
    // @ts-expect-error NotAHandler has no handle method.
    app.get('/service', service(NotAHandler));
    // @ts-expect-error A bare key needs service().
    expect(() => app.get('/key', 'users')).toThrow(ApplicationError);
  });
});

describe('Duplicate routes', () => {
  it('refuses a second route with the same method and path', () => {
    const app = new Application(new FakeEngine()).get('/a', () => 'first');
    expect(() => app.get('/a/', () => 'second')).toThrow(
      /GET \/a\/ is already registered/,
    );
    expect(() =>
      app.group('/a', (group) => group.get('/', () => 'grouped')),
    ).toThrow(ApplicationError);
  });

  it('compares paths as Express matches them: case and parameter names ignored', () => {
    const app = new Application(new FakeEngine())
      .get('/users/:id', () => 'first')
      .get('/files/*rest', () => 'files');
    expect(() => app.get('/Users/:name', () => 'second')).toThrow(
      ApplicationError,
    );
    expect(() => app.get('/files/*path', () => 'other')).toThrow(
      ApplicationError,
    );
    expect(() => app.get('/users/:id/posts', () => 'posts')).not.toThrow();
  });

  it('accepts the same path for another method', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/a', () => 'get')
      .post('/a', () => 'post');
    await app.start();

    expect((await engine.send('POST', '/a')).body).toBe('post');
  });
});

describe('Hidden routes', () => {
  it('refuses a route that an earlier parameter route matches', () => {
    const app = new Application(new FakeEngine()).get(
      '/users/:id',
      () => 'user',
    );
    expect(() => app.get('/users/me', () => 'me')).toThrow(
      new ApplicationError(
        'The route GET /users/me would never run: GET /users/:id, added before it, matches every path it does. Add the more specific route first.',
      ),
    );
  });

  it('refuses a route under an earlier wildcard, in a group too', () => {
    const app = new Application(new FakeEngine()).get(
      '/files/*path',
      () => 'file',
    );
    expect(() => app.get('/files/a/:name', () => 'a')).toThrow(
      /GET \/files\/a\/:name would never run/,
    );
    expect(() => app.get('/files/*other/', () => 'other')).toThrow(
      ApplicationError,
    );
    expect(() =>
      app.group('/Files', (group) => group.get('/readme', () => 'readme')),
    ).toThrow(ApplicationError);
  });

  it('refuses a HEAD route after a GET route that answers HEAD for it', () => {
    const app = new Application(new FakeEngine())
      .get('/users/:id', () => 'user')
      .route('HEAD', '/files/head', () => undefined);
    expect(() => app.route('HEAD', '/Users/:name/', () => undefined)).toThrow(
      new ApplicationError(
        'The route HEAD /Users/:name/ would never run: GET /users/:id, added before it, also answers HEAD requests for every path it matches. Add the HEAD route first.',
      ),
    );
    expect(() => app.route('HEAD', '/users/me', () => undefined)).toThrow(
      /HEAD \/users\/me would never run/,
    );
    // HEAD first, then GET: both run.
    expect(() => app.get('/files/head', () => 'file')).not.toThrow();
    expect(() => app.route('HEAD', '/other', () => undefined)).not.toThrow();
  });

  it('accepts the more specific route first, and routes that differ', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/users/me', () => 'me')
      .get('/users/:id', ({ params }) => params.id)
      .post('/users/new', () => 'new')
      .get('/users/:id/posts', () => 'posts')
      .get('/files/*path', () => 'file')
      // A wildcard needs at least one segment, so /files itself is not hidden.
      .get('/files', () => 'files')
      .get('/', () => 'root');
    await app.start();

    expect((await engine.get('/users/me')).body).toBe('me');
    expect((await engine.get('/users/7')).body).toBe('7');
    expect((await engine.get('/files')).body).toBe('files');
  });
});

describe('Route paths', () => {
  const add = (path: string) => () =>
    new Application(new FakeEngine()).get(path, () => 'never');

  it.each([
    ['/users{/:id}', /"users\{", which isn't supported/],
    ['/(a|b)', /isn't supported/],
    ['/files/:name.json', /":name.json", whose name isn't an identifier/],
    ['/:from-:to', /isn't an identifier/],
    ['/users/:', /isn't an identifier/],
    ['/a/:"b"', /isn't an identifier/],
    ['/*rest/more', /"\*rest" before its end: a wildcard must come last/],
    ['/a//b', /has an empty segment/],
  ])('refuses %s as the route is added, on any engine', (path, message) => {
    expect(add(path)).toThrow(ApplicationError);
    expect(add(path)).toThrow(message);
  });

  it('refuses a parameter named twice, across groups too', () => {
    expect(() =>
      new Application(new FakeEngine()).group('/shops/:id', (shop) =>
        shop.get('/orders/:id', () => 'never'),
      ),
    ).toThrow(
      'The route path "/shops/:id/orders/:id" has two parameters named "id".',
    );
  });
});

describe('Requests no route matches', () => {
  it('answers 405 with Allow where another method has a route', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/users/:id', () => 'user')
      .delete('/users/:id', () => 'gone')
      .post('/users', () => 'made');
    await app.start();

    expect(await engine.send('PUT', '/users/7')).toMatchObject({
      status: 405,
      headers: { allow: 'GET, HEAD, DELETE' },
      body: { title: 'Method Not Allowed', status: 405 },
    });
    expect(await engine.send('GET', '/users/')).toMatchObject({
      status: 405,
      headers: { allow: 'POST' },
    });
    const missing = await engine.send('PUT', '/orders');
    expect(missing.status).toBe(404);
    expect(missing.headers).not.toHaveProperty('allow');
  });
});
