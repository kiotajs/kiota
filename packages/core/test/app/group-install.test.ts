import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Application,
  ApplicationError,
  ConfigKey,
  Token,
  inject,
  type Module,
  type RouteGroup,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Greeting = new Token<string>('Greeting');

/** Adds a route, a nested group and an interceptor, and app-wide parts. */
const greetings: Module = (app) => {
  app.container.value(Greeting, 'hello');
  app
    .onStart(() => undefined)
    .intercept(async (call, next) => `[${String(await next.handle(call))}]`)
    .get('/hi', ({ scope }) => scope.get(Greeting))
    .group('/more', (more) => more.get('/', () => 'more'));
};

describe('Async modules and groups', () => {
  // As the types let through: an async function fits one returning void.
  const late: (routes: RouteGroup) => unknown = async (routes) => {
    routes.get('/secret', () => 'secret');
    await Promise.resolve();
    routes.intercept(() => {
      throw new Error('late');
    });
    throw new Error('nobody hears this');
  };

  it('are refused, since nothing waits for them', () => {
    const app = new Application(new FakeEngine());
    expect(() => app.install(late as Module)).toThrow(
      "A module can't be async",
    );
    expect(() => app.group('/admin', late as (group: unknown) => void)).toThrow(
      "A group's function can't be async",
    );
    expect(() =>
      app.group('/api', (api) => {
        api.install(late);
      }),
    ).toThrow(ApplicationError);
  });

  it('may return anything else, such as the app', () => {
    const app = new Application(new FakeEngine());
    app
      .install((setup) => setup.get('/a', () => 1))
      .group('/b', (group) => group.get('/', () => 2));
    expect(app.routes()).toHaveLength(2);
  });
});

describe('Modules installed in a group', () => {
  it('put their routes and interceptors in the group', async () => {
    const engine = new FakeEngine();
    const prefixes: string[] = [];
    await using app = new Application(engine)
      .group('/api', { docs: { tags: ['api'] } }, (api) => {
        api
          .intercept(
            async (call, next) => `api ${String(await next.handle(call))}`,
          )
          .install((setup) => {
            expectTypeOf(setup.prefix).toEqualTypeOf<string>();
            prefixes.push(setup.prefix);
          })
          .install(greetings);
      })
      .get('/outside', () => 'outside');
    await app.start();

    expect(prefixes).toEqual(['/api']);
    expect((await engine.send('GET', '/api/hi')).body).toBe('api [hello]');
    expect((await engine.send('GET', '/api/more')).body).toBe('api [more]');
    // The module's interceptor stays in the group.
    expect((await engine.send('GET', '/outside')).body).toBe('outside');
    expect(app.routes().map(({ path, docs }) => [path, docs.tags])).toEqual([
      ['/api/hi', ['api']],
      ['/api/more', ['api']],
      ['/outside', undefined],
    ]);
  });

  it('add their exception handlers to the group, everything else to the app', async () => {
    const engine = new FakeEngine();
    const events: string[] = [];
    class Oops extends Error {}
    await using app = new Application(engine);
    app
      .group('/g', (g) =>
        g.install((setup) => {
          expect(setup.container).toBe(app.container);
          expect(setup.log).toBe(app.log);
          const chained = setup
            .onStart(() => events.push('start'))
            .onResponse((call) => events.push(`response ${call.path}`))
            .exception(Oops, 418)
            .get('/oops', () => {
              throw new Oops();
            });
          expect(chained).toBe(setup);
          expect(setup.routes().map((route) => route.path)).toEqual([
            '/g/oops',
          ]);
        }),
      )
      .get('/top', () => {
        throw new Oops();
      });
    await app.start();

    await expect(engine.send('GET', '/top')).rejects.toBeInstanceOf(Oops);
    expect((await engine.send('GET', '/g/oops')).status).toBe(418);
    expect(events).toEqual(['start', 'response /top', 'response /g/oops']);
  });

  it('add their settings and the other hooks to the app too', async () => {
    const events: string[] = [];
    const Port = new ConfigKey('Port', () => 8080, { section: 'port' });
    const User = new Token<string>('User');
    const app = new Application(new FakeEngine(), { config: {} });
    app.group('/g', (g) =>
      g.install((setup) => {
        setup
          .config(Port)
          .declareScopeValue(User)
          .onReady(() => events.push('ready'))
          .onStopping(() => events.push('stopping'))
          .onStopped(() => events.push('stopped'))
          .get(
            '/user',
            inject([User], (user) => user),
          );
      }),
    );
    await app.start();
    expect(app.container.get(Port)).toBe(8080);
    await app.stop();
    expect(events).toEqual(['ready', 'stopping', 'stopped']);
  });

  it('refuse what is not a function, such as a module never called', () => {
    const app = new Application(new FakeEngine());
    expect(() => app.install({} as Module)).toThrow(
      new ApplicationError('install needs a module: a function.'),
    );
  });

  it('refuse a module once the app has started', async () => {
    let later: ((module: Module) => void) | undefined;
    const app = new Application(new FakeEngine()).group('/g', (g) => {
      later = (module) => g.install(module);
    });
    await app.start();
    expect(() => later?.(() => undefined)).toThrow(ApplicationError);
    await app.stop();
  });
});
