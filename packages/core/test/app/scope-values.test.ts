import { describe, expect, it } from 'vitest';
import {
  Application,
  ContainerBuildError,
  Token,
  inject,
  service,
  type Handler,
  type InterceptorFunction,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const User = new Token<string>('User');
const signIn: InterceptorFunction = (call, next) => {
  call.scope.value(User, 'ada');
  return next.handle(call);
};
const whoami = inject([User], (user) => user);

class Profile implements Handler {
  constructor(private readonly user: string) {}
  handle(): unknown {
    return this.user;
  }
}

describe('Scope values declared in a group', () => {
  it('count for its routes, those of its groups and of its modules', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).group('/me', (me) => {
      me.get('/before', whoami)
        .install((setup) => setup.intercept(signIn).declareScopeValue(User))
        .group('/deep', (deep) => {
          deep.get('/', whoami).get('/profile', service(Profile));
        });
    });
    app.container.class(Profile, [User], { lifetime: 'scoped' });
    await app.start();
    for (const path of ['/me/before', '/me/deep', '/me/deep/profile']) {
      expect((await engine.send('GET', path)).body, path).toBe('ada');
    }
  });

  it('are refused for a route outside it, itself or through a service', async () => {
    const connected: string[] = [];
    const app = new Application(new FakeEngine())
      .group('/me', (me) => {
        me.intercept(signIn).declareScopeValue(User).get('/', whoami);
      })
      .get('/who', whoami)
      .get('/profile', service(Profile))
      .get('/fine', () => 'x');
    app.container
      .factory(new Token('db'), () => connected.push('db'))
      .class(Profile, [User], { lifetime: 'scoped' });
    const error = (await app.start().catch((e: unknown) => e)) as Error;
    expect(error.message).toContain(
      '  - GET /who needs Token(User)\n  - GET /profile needs Token(User) (for Profile)\n',
    );
    expect(error.message).not.toContain('/me');
    expect(error.message).not.toContain('/fine');
    expect(connected).toEqual([]);
  });

  it('are refused for interceptors outside it', async () => {
    const audit: InterceptorFunction = inject([User], (_user, call, next) =>
      next.handle(call),
    );
    const app = new Application(new FakeEngine())
      .intercept(audit)
      .group('/a', (outer) => {
        outer.intercept(audit).group('/me', (me) => {
          me.intercept(signIn)
            .declareScopeValue(User)
            .get('/', { interceptors: [audit] }, whoami);
        });
      });
    await expect(app.start()).rejects.toThrow(
      '  - An interceptor of the app needs Token(User)\n  - GET /a/me needs Token(User)\n',
    );
  });

  it('count for every route when declared on the app, or registered', async () => {
    await using app = new Application(new FakeEngine())
      .declareScopeValue(User)
      .get('/', whoami);
    await app.start();

    await using registered = new Application(new FakeEngine())
      .group('/me', (me) => {
        me.declareScopeValue(User).get('/', whoami);
      })
      .get('/', whoami);
    registered.container.value(User, 'nobody');
    await registered.start();
  });

  it('leave a service nothing provides to the container', async () => {
    const app = new Application(new FakeEngine()).get('/', service(Profile));
    app.container.class(Profile, [User], { lifetime: 'scoped' });
    await expect(app.start()).rejects.toThrow(ContainerBuildError);
  });

  it('are named in the error of a request nothing gave one to', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .declareScopeValue(User)
      .get('/', whoami);
    await app.start();
    await expect(engine.send('GET', '/')).rejects.toThrow(
      'No service is registered for Token(User). It was declared as a value that scopes provide, but nothing gave it to this scope: call scope.value for it first',
    );
  });

  it('are suggested for a key nothing provides, with the routes that need it', async () => {
    const app = new Application(new FakeEngine()).intercept(signIn);
    for (const path of ['/a', '/b', '/c', '/d', '/e']) app.get(path, whoami);
    await expect(app.start()).rejects.toThrow(
      /- Token\(User\), for GET \/a, GET \/b, GET \/c and 2 more\n.*declareScopeValue/,
    );
  });
});
