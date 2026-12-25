import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  Application,
  ApplicationError,
  Container,
  Token,
  reply,
  respondsItself,
  ContainerBuildError,
  type Module,
} from '../../src/index.js';
import type { TestRequest } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';
import { key } from '../keys.js';

class Greeter {
  greet(name: string): string {
    return `Hello, ${name}!`;
  }
}

describe('Application', () => {
  it('routes requests to handlers and sends what they return', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    app.container.class(Greeter, { lifetime: 'singleton' });
    app.get('/hello', ({ scope }) => scope.get(Greeter).greet('kiota'));
    await app.start();

    expect(await engine.send('GET', '/hello')).toEqual({
      sent: true,
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      body: 'Hello, kiota!',
    });
  });

  it('has a shortcut for each method', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/', () => 'get')
      .post('/', () => 'post')
      .put('/', () => 'put')
      .patch('/', () => 'patch')
      .delete('/', () => 'delete')
      .route('OPTIONS', '/', () => 'options');
    await app.start();

    for (const method of [
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ] as const) {
      expect((await engine.send(method, '/')).body).toBe(method.toLowerCase());
    }
  });

  it('gives each request a scope holding the request and response', async () => {
    const engine = new FakeEngine();
    const disposed: string[] = [];
    class RequestLog {
      constructor(readonly request: TestRequest) {}
      [Symbol.dispose](): void {
        disposed.push(this.request.url);
      }
    }
    await using app = new Application(engine);
    app.container.factory(
      RequestLog,
      (r) => new RequestLog(r.get(engine.requestKey)),
      {
        lifetime: 'scoped',
      },
    );
    const seen: unknown[] = [];
    app.get('/a', ({ scope, request, response }) => {
      seen.push(scope.get(RequestLog) === scope.get(RequestLog));
      seen.push(scope.get(engine.responseKey) === response);
      return scope.get(RequestLog).request === request;
    });
    await app.start();

    expect((await engine.send('GET', '/a')).body).toBe(true);
    await engine.send('GET', '/a');
    expect(seen).toEqual([true, true, true, true]);
    expect(disposed).toEqual(['/a', '/a']);
  });

  it('disposes the scope when the handler throws, and rethrows', async () => {
    const engine = new FakeEngine();
    let disposed = false;
    await using app = new Application(engine);
    app.container.factory(
      key('resource'),
      () => ({
        [Symbol.dispose]: () => {
          disposed = true;
        },
      }),
      { lifetime: 'scoped' },
    );
    app.get('/', ({ scope }) => {
      scope.get(key('resource'));
      throw new Error('boom');
    });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('boom');
    expect(disposed).toBe(true);
  });

  it('runs interceptors around handlers, first added outermost', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    await using app = new Application(engine)
      .intercept(async (call, next) => {
        order.push('outer in');
        const result = await next.handle(call);
        order.push('outer out');
        return { wrapped: result };
      })
      .intercept(async (call, next) => {
        order.push('inner in');
        const result = await next.handle(call);
        order.push('inner out');
        return result;
      })
      .get('/', () => {
        order.push('handler');
        return 'body';
      });
    await app.start();

    expect((await engine.send('GET', '/')).body).toEqual({ wrapped: 'body' });
    expect(order).toEqual([
      'outer in',
      'inner in',
      'handler',
      'inner out',
      'outer out',
    ]);
  });

  it('lets an interceptor answer without calling the handler', async () => {
    const engine = new FakeEngine();
    let handled = false;
    await using app = new Application(engine)
      .intercept(() => 'denied')
      .get('/', () => {
        handled = true;
      });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('denied');
    expect(handled).toBe(false);
  });

  it('answers 204 for a handler that returns nothing and sent nothing, keeping a status it set', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/', () => undefined)
      .get('/accepted', ({ response }) => {
        response.status = 202;
      })
      .get('/self', ({ response }) => {
        Object.assign(response, { sent: true, status: 418, body: 'tea' });
      })
      .get('/forgot', () => 'lost', {
        // An interceptor that forgets to return the handler's value.
        interceptors: [
          async (call, next) => {
            await next.handle(call);
          },
        ],
      });
    await app.start();

    expect(await engine.send('GET', '/')).toEqual({
      sent: true,
      status: 204,
      headers: {},
      body: undefined,
    });
    expect(await engine.send('GET', '/accepted')).toMatchObject({
      sent: true,
      status: 202,
    });
    expect(await engine.send('GET', '/self')).toMatchObject({
      status: 418,
      body: 'tea',
    });
    expect(await engine.send('GET', '/forgot')).toMatchObject({ status: 204 });
  });

  it.each([204, 205, 304])('sends no body with a %i', async (status) => {
    const stream = Readable.from(['x']);
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/text', () => reply(status, 'x', { 'x-kept': 'yes' }))
      .get('/stream', () => reply(status, stream));
    await app.start();
    expect(await engine.send('GET', '/text')).toEqual({
      sent: true,
      status,
      headers: { 'x-kept': 'yes' },
      body: undefined,
    });
    expect((await engine.send('GET', '/stream')).body).toBeUndefined();
    expect(stream.destroyed).toBe(true);
  });

  it('sends nothing for a handler that returns respondsItself', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/', () => respondsItself)
      .exception(TypeError, () => respondsItself)
      .get('/error', () => {
        throw new TypeError('x');
      });
    await app.start();

    expect(await engine.send('GET', '/')).toEqual({
      sent: false,
      status: 200,
      headers: {},
      body: undefined,
    });
    expect(await engine.send('GET', '/error')).toMatchObject({ sent: false });
  });

  it('refuses a second call to next', async () => {
    const engine = new FakeEngine();
    let runs = 0;
    await using app = new Application(engine)
      .intercept(async (call, next) => {
        await next.handle(call);
        return next.handle(call);
      })
      .get('/', () => {
        runs += 1;
        return 'once';
      });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow(
      'An interceptor called next.handle() twice.',
    );
    expect(runs).toBe(1);
  });

  it('installs modules, and plugins as functions returning modules', async () => {
    const engine = new FakeEngine();
    const GreetingToken = new Token<string>('Greeting');
    const greeting =
      (text: string): Module =>
      (app) => {
        app.container.value(GreetingToken, text);
      };
    const routes: Module = (app) => {
      app.get('/', ({ scope }) => scope.get(GreetingToken));
    };
    await using app = new Application(engine)
      .install(greeting('hi'))
      .install(routes);
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('hi');
  });

  it('uses the container it is given', async () => {
    const container = new Container().value(key('answer'), 42);
    const engine = new FakeEngine();
    await using app = new Application(engine, { container });
    app.get('/', ({ scope }) => scope.get(key('answer')));
    await app.start();

    expect(app.container).toBe(container);
    expect((await engine.send('GET', '/')).body).toBe(42);
  });

  it('validates the container on start, counting the request and response as scope values', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    app.container.alias(key('req'), engine.requestKey);
    app.container.factory(
      key('broken'),
      () => {
        throw new Error('no config');
      },
      { lifetime: 'singleton' },
    );

    await expect(app.start()).rejects.toThrow(ContainerBuildError);
    await expect(app.start()).rejects.toThrow(
      'Cannot start: the application is stopped.',
    );
    expect(engine.events).toEqual([]);
  });

  it('checks scoped services on start with buildScoped, with stand-ins for declared scope values', async () => {
    const CurrentUser = new Token<{ name: string }>('CurrentUser');
    const engine = new FakeEngine();
    const built: string[] = [];
    const app = new Application(engine, { buildScoped: true })
      .declareScopeValue(CurrentUser)
      .declareScopeValue(CurrentUser);
    app.container
      .factory(
        key('profile'),
        (r) => {
          built.push('profile');
          return {
            user: r.get(CurrentUser),
            request: r.get(engine.requestKey),
          };
        },
        { lifetime: 'scoped' },
      )
      .factory(key('greeting'), (r) => `Hi ${r.get(CurrentUser).name}`, {
        lifetime: 'scoped',
      })
      .factory(key('repo'), (r) => r.get(key('db')), { lifetime: 'scoped' });

    const error: unknown = await app.start().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContainerBuildError);
    expect((error as ContainerBuildError).failures.map((f) => f.key)).toEqual([
      key('repo'),
    ]);
    expect(built).toEqual(['profile']);
    expect(engine.events).toEqual([]);
  });

  it('leaves scoped services unbuilt on start by default', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    app.container.factory(key('repo'), (r) => r.get(key('db')), {
      lifetime: 'scoped',
    });
    await app.start();
    expect(engine.listening).toBe(true);
  });

  it('counts declared scope values for aliases and refuses them once started', async () => {
    const CurrentUser = new Token<{ name: string }>('CurrentUser');
    const engine = new FakeEngine();
    await using app = new Application(engine).declareScopeValue(CurrentUser);
    app.container.alias(key('user'), CurrentUser);
    await app.start();
    expect(() => app.declareScopeValue(key('other'))).toThrow(
      'Cannot declare a scope value: the application is started.',
    );
  });

  it('stops the engine before disposing the container', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    app.container.factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => engine.events.push('db disposed'),
      }),
      { lifetime: 'singleton' },
    );
    expect(await app.start({ port: 8080 })).toEqual({
      host: '::',
      port: 8080,
      url: 'http://[::]:8080',
    });
    expect(engine.listening).toBe(true);

    await app.stop();
    await app.stop();
    expect(engine.events).toEqual([
      'engine start',
      'engine stop',
      'db disposed',
    ]);
  });

  it('keeps the container when the engine fails to stop, and stops on retry', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    app.container.factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => engine.events.push('db disposed'),
      }),
      { lifetime: 'singleton' },
    );
    await app.start();
    engine.failStop = new Error('still busy');

    await expect(app.stop()).rejects.toThrow('still busy');
    expect(engine.events).toEqual(['engine start', 'engine stop']);

    engine.failStop = undefined;
    await app.stop();
    expect(engine.events).toEqual([
      'engine start',
      'engine stop',
      'engine stop',
      'db disposed',
    ]);
  });

  it('disposes the container and rethrows when the engine fails to start', async () => {
    const engine = new FakeEngine();
    engine.failStart = new Error('port in use');
    let disposed = false;
    const app = new Application(engine);
    app.container.factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => {
          disposed = true;
        },
      }),
      { lifetime: 'singleton' },
    );

    await expect(app.start()).rejects.toThrow('port in use');
    expect(disposed).toBe(true);
    expect(engine.events).toEqual(['engine start', 'engine stop']);
  });

  it('waits for a start in progress before stopping', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    const started = app.start();
    await app.stop();
    await started;
    expect(engine.events).toEqual(['engine start', 'engine stop']);
  });

  it('can be stopped before it starts', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    await app.stop();
    await expect(app.start()).rejects.toThrow(ApplicationError);
    expect(engine.events).toEqual([]);
  });

  it('refuses changes once started', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    await app.start();
    expect(() => app.get('/', () => 'late')).toThrow(
      'Cannot add a route: the application is started.',
    );
    expect(() => app.intercept(() => undefined)).toThrow(ApplicationError);
    expect(() => app.install(() => undefined)).toThrow(ApplicationError);
  });
});
