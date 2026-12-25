import { describe, expect, it, vi } from 'vitest';
import {
  CircularDependencyError,
  Container,
  ContainerBuildError,
  NotRegisteredError,
  RegistrationError,
  ScopeError,
  Token,
  type BuildOptions,
  type Lifetime,
} from '../../src/index.js';
import { key } from '../keys.js';

/** What `build` finds wrong, as the key each failure is under and its first line. */
const failuresOf = async (
  container: Container,
  options?: BuildOptions,
): Promise<[string, string][]> => {
  const error: unknown = await container
    .build(options)
    .catch((e: unknown) => e);
  if (error === undefined) return [];
  if (!(error instanceof ContainerBuildError)) throw error as Error;
  return error.failures.map((failure) => [
    (failure.key as Token<unknown>).description,
    (failure.error as Error).message.split('\n')[0] ?? '',
  ]);
};

const errorsOf = async (container: Container): Promise<unknown[]> => {
  const error: unknown = await container.build().catch((e: unknown) => e);
  return (error as ContainerBuildError).failures.map(
    (failure) => failure.error,
  );
};

describe('What build checks before it builds', () => {
  const lifetimes: Lifetime[] = ['singleton', 'scoped', 'transient'];

  it.each(lifetimes)(
    'finds a loop of %s services, and builds nothing',
    async (lifetime) => {
      const create = vi.fn(() => ({}));
      const container = new Container()
        .factory(key('db'), create)
        .factory(key('a'), [key('b')], create, { lifetime })
        .factory(key('b'), [key('c')], create, { lifetime })
        .alias(key('c'), key('a'));
      expect(await failuresOf(container)).toEqual([
        [
          'a',
          'Circular dependency: Token(a) -> Token(b) -> Token(c) -> Token(a).',
        ],
      ]);
      expect((await errorsOf(container))[0]).toBeInstanceOf(
        CircularDependencyError,
      );
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('finds each missing key once, with who asked first, and builds nothing', async () => {
    const connect = vi.fn(() => ({}));
    const container = new Container()
      .factory(key('db'), connect)
      .factory(key('users'), [key('db'), key('clock')], connect, {
        lifetime: 'scoped',
      })
      .factory(key('orders'), [key('users'), key('clock')], connect, {
        lifetime: 'scoped',
      })
      .factory(key('mail'), [key('smtp')], connect, { lifetime: 'transient' })
      .factory(key('plugins'), [key('missing')], connect, { multi: true })
      .alias(key('dangling'), key('nothing'))
      .alias(key('loop'), key('loop2'))
      .alias(key('loop2'), key('loop'));
    expect(await failuresOf(container)).toEqual([
      [
        'users',
        'No service is registered for Token(clock) (while resolving Token(users)).',
      ],
      [
        'mail',
        'No service is registered for Token(smtp) (while resolving Token(mail)).',
      ],
      [
        'plugins',
        expect.stringMatching(
          /^No service is registered for Token\(missing\) \(while resolving Token\(plugins\)\)\./,
        ),
      ],
      [
        'dangling',
        'No service is registered for Token(nothing) (while resolving Token(dangling)).',
      ],
      [
        'loop',
        'Circular dependency: Token(loop) -> Token(loop2) -> Token(loop).',
      ],
    ]);
    expect((await errorsOf(container))[0]).toBeInstanceOf(NotRegisteredError);
    expect(connect).not.toHaveBeenCalled();
  });

  it('finds a scoped service under a singleton, whatever is between them', async () => {
    const create = vi.fn(() => ({}));
    const container = new Container()
      // Fine by itself: a scope can resolve it.
      .factory(key('step'), [key('request')], create, { lifetime: 'transient' })
      .factory(key('request'), [], create, { lifetime: 'scoped' })
      .alias(key('any step'), key('step'))
      .factory(key('cache'), [key('any step')], create);
    expect(await failuresOf(container)).toEqual([
      [
        'cache',
        expect.stringMatching(
          /^Token\(request\) is scoped and cannot be resolved outside a scope \(while resolving Token\(cache\) -> Token\(any step\) -> Token\(step\)\)\. Token\(cache\) is a singleton, so it can't depend on it: register Token\(cache\) as scoped\./,
        ),
      ],
    ]);
    expect((await errorsOf(container))[0]).toBeInstanceOf(ScopeError);
    expect(create).not.toHaveBeenCalled();
  });

  it('counts the keys that scopes provide, except under a singleton', async () => {
    const Request = new Token<string>('Request');
    const create = vi.fn(() => ({}));
    const fine = new Container()
      .alias(key('request'), Request)
      .factory(key('user'), [key('request')], create, { lifetime: 'scoped' })
      .factory(key('job'), [Request], create, { lifetime: 'transient' });
    expect(await failuresOf(fine, { scopeKeys: [Request] })).toEqual([]);
    expect(await failuresOf(fine)).toHaveLength(1);

    const captive = new Container().factory(key('cache'), [Request], create);
    expect(await failuresOf(captive, { scopeKeys: [Request] })).toEqual([
      [
        'cache',
        "No service is registered for Token(Request) (while resolving Token(cache)). If Token(Request) is a value each scope provides (scope.value), Token(cache) can't see it, since it is a singleton: register Token(cache) as scoped.",
      ],
    ]);
  });

  it('checks a registration for a key that scopes provide too', async () => {
    const Request = new Token<string>('Request');
    const container = new Container().factory(
      Request,
      [key('missing')],
      () => 'r1',
    );
    expect(await failuresOf(container, { scopeKeys: [Request] })).toHaveLength(
      1,
    );
  });

  it('finds a list taken as one service, but not an alias of a list', async () => {
    const container = new Container()
      .value(key('plugin'), 1, { multi: true })
      .alias(key('plugins'), key('plugin'))
      .factory(key('host'), [key('plugins')], () => ({}), {
        lifetime: 'scoped',
      });
    expect(await failuresOf(container)).toEqual([
      [
        'host',
        "Token(plugin) has multi registrations, so Token(host) can't take it as one service: read the list with getAll, in a factory that takes the resolver.",
      ],
    ]);
    expect((await errorsOf(container))[0]).toBeInstanceOf(RegistrationError);
  });

  it('leaves what a factory asks its resolver for to be found when it runs', async () => {
    const container = new Container().factory(
      key('repo'),
      (r) => r.get(key('nothing')),
      { lifetime: 'scoped' },
    );
    expect(await failuresOf(container)).toEqual([]);
  });

  it('does not follow a service again for each one that needs it', async () => {
    const container = new Container();
    const at = (level: number) => key(`level ${String(level)}`);
    container.value(at(0), 0);
    // Twice as many paths at each level.
    for (let level = 1; level <= 60; level += 1) {
      container.factory(at(level), [at(level - 1), at(level - 1)], () => 0, {
        lifetime: level % 2 === 0 ? 'transient' : 'scoped',
      });
    }
    expect(await failuresOf(container)).toEqual([]);
  });
});
