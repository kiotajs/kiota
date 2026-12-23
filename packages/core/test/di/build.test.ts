import { describe, expect, it, vi } from 'vitest';
import {
  CircularDependencyError,
  Container,
  DisposedError,
  NotRegisteredError,
  ServiceNotCreatedError,
  Token,
  type Resolver,
  ContainerBuildError,
} from '../../src/index.js';
import { key } from '../keys.js';

describe('Build', () => {
  const failuresOf = async (container: Container): Promise<string[]> => {
    const error = await container.build().then(
      () => undefined,
      (e: unknown) => e,
    );
    return error instanceof ContainerBuildError
      ? error.failures.map(({ error: e }) => (e as Error).message)
      : [];
  };

  it('passes, and leaves the singletons it built cached', async () => {
    const factory = vi.fn(() => ({}));
    const container = new Container()
      .factory(key('db'), factory, { lifetime: 'singleton' })
      .factory(key('ready'), () => Promise.resolve(1), {
        lifetime: 'singleton',
      })
      .alias(key('database'), key('db'));
    await container.build();
    container.get(key('database'));
    expect(factory).toHaveBeenCalledOnce();
  });

  it('reports every failure at once, each broken service once', async () => {
    const container = new Container()
      .factory(
        key('db'),
        () => {
          throw new Error('offline');
        },
        { lifetime: 'singleton' },
      )
      .factory(key('repo'), (r) => r.get(key('db')), { lifetime: 'singleton' })
      .factory(key('users'), (r) => r.get(key('db')), { lifetime: 'singleton' })
      .factory(key('cache'), () => Promise.reject(new Error('no redis')), {
        lifetime: 'singleton',
      })
      .factory(key('mailer'), (r) => r.get(key('smtp')), {
        lifetime: 'singleton',
      })
      .alias(key('loop'), key('loop2'))
      .alias(key('loop2'), key('loop'))
      .alias(key('dangling'), key('missing'));
    const error = await container.build().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ContainerBuildError);
    const { failures, message } = error as ContainerBuildError;
    expect(failures.map((f) => f.key)).toEqual(
      ['db', 'cache', 'mailer', 'loop', 'dangling'].map(key),
    );
    expect(failures[0]?.error).toBeInstanceOf(ServiceNotCreatedError);
    expect(failures[3]?.error).toBeInstanceOf(CircularDependencyError);
    expect(failures[4]?.error).toBeInstanceOf(NotRegisteredError);
    expect(message).toMatch(
      /^5 registrations failed to build:\n {2}- Token\(db\): /,
    );
    expect(message).toContain(
      '- Token(cache): Could not create Token(cache): no redis',
    );
  });

  it('builds singleton multi entries but no scoped or transient services', async () => {
    const transient = vi.fn(() => 1);
    const scoped = vi.fn(() => 1);
    const plugin = vi.fn(() => 'p');
    const container = new Container()
      .factory(key('t'), transient, { lifetime: 'transient' })
      .factory(key('s'), scoped, { lifetime: 'scoped' })
      .factory(key('plugins'), plugin, { lifetime: 'singleton', multi: true })
      .factory(key('plugins'), transient, {
        lifetime: 'transient',
        multi: true,
      });
    await container.build();
    expect(plugin).toHaveBeenCalledOnce();
    expect(transient).not.toHaveBeenCalled();
    expect(scoped).not.toHaveBeenCalled();
  });

  it('refuses to build a disposed container', async () => {
    const container = new Container();
    await container.dispose();
    await expect(container.build()).rejects.toThrow(DisposedError);
  });

  it('reports two broken keys that share a description', async () => {
    const first = new Token<number>('Config');
    const second = new Token<number>('Config');
    const container = new Container()
      .factory(
        first,
        () => {
          throw new Error('a broke');
        },
        { lifetime: 'singleton' },
      )
      .factory(
        second,
        () => {
          throw new Error('b broke');
        },
        { lifetime: 'singleton' },
      );
    const messages = await failuresOf(container);
    expect(messages).toHaveLength(2);
    expect(messages.join()).toContain('a broke');
    expect(messages.join()).toContain('b broke');
  });

  it('reports every broken entry of a multi key', async () => {
    const container = new Container()
      .factory(
        key('m'),
        () => {
          throw new Error('m1');
        },
        { lifetime: 'singleton', multi: true },
      )
      .factory(
        key('m'),
        () => {
          throw new Error('m2');
        },
        { lifetime: 'singleton', multi: true },
      );
    const messages = await failuresOf(container);
    expect(messages).toHaveLength(2);
    expect(messages.join()).toContain('m2');
  });

  it('still reports a broken service several singletons need once', async () => {
    const container = new Container()
      .factory(
        key('db'),
        () => {
          throw new Error('offline');
        },
        { lifetime: 'transient' },
      )
      .factory(key('repo'), (r) => r.get(key('db')), { lifetime: 'singleton' })
      .factory(key('users'), (r) => r.get(key('db')), { lifetime: 'singleton' })
      .factory(key('a'), (r) => r.get(key('missing')), {
        lifetime: 'singleton',
      })
      .factory(key('b'), (r) => r.get(key('missing')), {
        lifetime: 'singleton',
      });
    expect(await failuresOf(container)).toHaveLength(2);
  });

  it('reports a cycle once, however it is reached', async () => {
    const container = new Container()
      .factory(key('x'), (r) => r.get(key('cy1')), { lifetime: 'singleton' })
      .factory(key('cy1'), (r) => r.get(key('cy2')), { lifetime: 'singleton' })
      .factory(key('cy2'), (r) => r.get(key('cy1')), { lifetime: 'singleton' });
    expect(await failuresOf(container)).toHaveLength(1);
  });

  it('reports a cycle of async singletons that meet after an await', async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 1));
    const needs = (other: string) => async (r: Resolver) => {
      await wait();
      return r.get(key(other));
    };
    const container = new Container()
      .factory(key('a'), needs('b'))
      .factory(key('b'), needs('a'));
    const failures = await failuresOf(container);
    expect(failures[0]).toMatch(/Circular dependency/);
  });

  it('disposes an async singleton after the services that use it', async () => {
    const order: string[] = [];
    const closes = (name: string) => ({
      [Symbol.dispose]: () => order.push(name),
    });
    const container = new Container()
      .factory(
        key('db'),
        () =>
          new Promise((resolve) => {
            setTimeout(resolve, 1, closes('db'));
          }),
      )
      .factory(key('repo'), (r) => ({
        db: r.get(key('db')),
        ...closes('repo'),
      }));
    await container.build();
    await container.dispose();
    expect(order).toEqual(['repo', 'db']);
  });

  it('stops with DisposedError when the container is disposed meanwhile', async () => {
    let release: () => void = () => undefined;
    const later = vi.fn(() => 1);
    const container = new Container()
      .factory(
        key('slow'),
        () =>
          new Promise<number>((resolve) => {
            release = () => {
              resolve(1);
            };
          }),
        { lifetime: 'singleton' },
      )
      .factory(key('later'), later);
    const validation = container.build();
    const disposal = container.dispose();
    release();
    await expect(validation).rejects.toBeInstanceOf(DisposedError);
    await disposal;
    expect(later).not.toHaveBeenCalled();
  });

  it('accepts an alias to a key that scopes provide, when told about it', async () => {
    const RequestToken = new Token<string>('Request');
    const container = new Container()
      .alias(key('request'), RequestToken)
      .alias(key('req'), key('request'))
      .alias(key('mailer'), key('smtp'));
    expect(
      container.createScope().value(RequestToken, 'r1').get(key('req')),
    ).toBe('r1');
    expect(await failuresOf(container)).toHaveLength(2);
    expect(
      await container.build({ scopeValues: [RequestToken] }).then(
        () => [],
        (e: unknown) =>
          (e as ContainerBuildError).failures.map(({ key }) => key),
      ),
    ).toEqual([key('mailer')]);
  });
});

describe('Build scoped services', () => {
  const Request = new Token<{ readonly id: string }>('Request');

  const failuresOf = async (
    container: Container,
    scopeValues: Token<unknown>[] = [Request],
  ): Promise<string[]> => {
    const error = await container.build({ scoped: true, scopeValues }).then(
      () => undefined,
      (e: unknown) => e,
    );
    if (error === undefined) return [];
    if (!(error instanceof ContainerBuildError)) throw error as Error;
    return error.failures.map(({ error: e }) => (e as Error).message);
  };

  it('is off by default', async () => {
    const factory = vi.fn(() => {
      throw new Error('broken');
    });
    const container = new Container().factory(key('ctx'), factory, {
      lifetime: 'scoped',
    });
    await container.build();
    expect(factory).not.toHaveBeenCalled();
  });

  it('builds each scoped service once in a scope it then disposes', async () => {
    const disposed: string[] = [];
    const factory = vi.fn((r: { get: Container['get'] }) => ({
      request: r.get(Request),
    }));
    const container = new Container()
      .factory(key('ctx'), factory, {
        lifetime: 'scoped',
        dispose: () => {
          disposed.push('ctx');
        },
      })
      .factory(key('uses ctx'), (r) => r.get(key('ctx')), {
        lifetime: 'scoped',
      })
      .factory(key('job'), () => ({}), { lifetime: 'transient' });
    expect(await failuresOf(container)).toEqual([]);
    expect(factory).toHaveBeenCalledOnce();
    expect(disposed).toEqual(['ctx']);
  });

  it('reports a scoped service with a missing dependency or a failing factory', async () => {
    const container = new Container()
      .factory(key('repo'), (r) => r.get(key('nothing')), {
        lifetime: 'scoped',
      })
      .factory(
        key('async'),
        () => Promise.reject(new Error('cannot connect')),
        {
          lifetime: 'scoped',
        },
      )
      .factory(key('fine'), (r) => r.get(Request), { lifetime: 'scoped' });
    const failures = await failuresOf(container);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatch(
      /No service is registered for Token\(nothing\)/,
    );
    expect(failures[1]).toMatch(/cannot connect/);
  });

  it('reports a scope value it was not told about', async () => {
    const container = new Container().factory(
      key('ctx'),
      (r) => r.get(Request),
      {
        lifetime: 'scoped',
      },
    );
    expect(await failuresOf(container, [])).toEqual([
      expect.stringMatching(/No service is registered for Token\(Request\)/),
    ]);
  });

  it('skips a service that uses a stand-in while it is built', async () => {
    const container = new Container()
      .factory(key('id'), (r) => r.get(Request).id, { lifetime: 'scoped' })
      .factory(
        key('wrapped'),
        (r) => {
          try {
            return r.get(Request).id;
          } catch (error) {
            throw new Error('could not read', { cause: error });
          }
        },
        { lifetime: 'scoped' },
      )
      .factory(key('awaits'), (r) => Promise.resolve(r.get(Request)), {
        lifetime: 'scoped',
      });
    expect(await failuresOf(container)).toEqual([]);
  });

  it('reports a real disposal failure that comes with a stand-in one', async () => {
    const container = new Container()
      .factory(
        key<{ request: { readonly id: string } }>('reads on close'),
        (r) => ({ request: r.get(Request) }),
        {
          lifetime: 'scoped',
          dispose: (held) => {
            expect(held.request.id).toBeDefined();
          },
        },
      )
      .factory(key('broken'), () => ({}), {
        lifetime: 'scoped',
        dispose: () => {
          throw new Error('close failed');
        },
      });
    expect(await failuresOf(container)).toEqual(['close failed']);
  });

  it('reports the real members of an aggregate a factory throws', async () => {
    const container = new Container().factory(
      key('both'),
      (r) => {
        const errors: unknown[] = [new Error('real')];
        try {
          expect(r.get(Request).id).toBeDefined();
        } catch (error) {
          errors.push(error);
        }
        throw new AggregateError(errors, 'several');
      },
      { lifetime: 'scoped' },
    );
    expect(await failuresOf(container)).toEqual([
      expect.stringMatching(/Could not create Token\(both\)/),
    ]);
  });

  it('reports a scope value key with multi registrations', async () => {
    const Plugins = new Token<string>('Plugins');
    const container = new Container()
      .value(Plugins, 'a', { multi: true })
      .factory(key('broken'), (r) => r.get(key('nothing')), {
        lifetime: 'scoped',
      });
    const failures = await failuresOf(container, [Request, Plugins]);
    expect(failures).toEqual([
      expect.stringMatching(/Plugins.*multi registrations/),
      expect.stringMatching(/No service is registered for Token\(nothing\)/),
    ]);
  });

  it('reports a failing dispose hook of the throwaway scope', async () => {
    const container = new Container().factory(key('ctx'), () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        throw new Error('close failed');
      },
    });
    expect(await failuresOf(container)).toEqual(['close failed']);
  });
});
