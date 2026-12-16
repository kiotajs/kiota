import { describe, expect, it, vi } from 'vitest';
import {
  CircularDependencyError,
  Container,
  DisposedError,
  NotRegisteredError,
  ServiceNotCreatedError,
  Token,
  ContainerValidationError,
} from '../../src/index.js';

describe('Validate', () => {
  const failuresOf = async (container: Container): Promise<string[]> => {
    const error = await container.validate().then(
      () => undefined,
      (e: unknown) => e,
    );
    return error instanceof ContainerValidationError
      ? error.failures.map(({ error: e }) => (e as Error).message)
      : [];
  };

  it('passes, and leaves the singletons it built cached', async () => {
    const factory = vi.fn(() => ({}));
    const container = new Container()
      .factory('db', factory, { lifetime: 'singleton' })
      .factory('ready', () => Promise.resolve(1), { lifetime: 'singleton' })
      .alias('database', 'db');
    await container.validate();
    container.get('database');
    expect(factory).toHaveBeenCalledOnce();
  });

  it('reports every failure at once, each broken service once', async () => {
    const container = new Container()
      .factory(
        'db',
        () => {
          throw new Error('offline');
        },
        { lifetime: 'singleton' },
      )
      .factory('repo', (r) => r.get('db'), { lifetime: 'singleton' })
      .factory('users', (r) => r.get('db'), { lifetime: 'singleton' })
      .factory('cache', () => Promise.reject(new Error('no redis')), {
        lifetime: 'singleton',
      })
      .factory('mailer', (r) => r.get('smtp'), { lifetime: 'singleton' })
      .alias('loop', 'loop2')
      .alias('loop2', 'loop')
      .alias('dangling', 'missing');
    const error = await container.validate().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ContainerValidationError);
    const { failures, message } = error as ContainerValidationError;
    expect(failures.map((f) => f.key)).toEqual([
      'db',
      'cache',
      'mailer',
      'loop',
      'dangling',
    ]);
    expect(failures[0]?.error).toBeInstanceOf(ServiceNotCreatedError);
    expect(failures[3]?.error).toBeInstanceOf(CircularDependencyError);
    expect(failures[4]?.error).toBeInstanceOf(NotRegisteredError);
    expect(message).toMatch(
      /^5 registrations failed validation:\n {2}- "db": /,
    );
    expect(message).toContain('- "cache": Could not create "cache": no redis');
  });

  it('builds singleton multi entries but no scoped or transient services', async () => {
    const transient = vi.fn(() => 1);
    const scoped = vi.fn(() => 1);
    const plugin = vi.fn(() => 'p');
    const container = new Container()
      .factory('t', transient, { lifetime: 'transient' })
      .factory('s', scoped, { lifetime: 'scoped' })
      .factory('plugins', plugin, { lifetime: 'singleton', multi: true })
      .factory('plugins', transient, { lifetime: 'transient', multi: true });
    await container.validate();
    expect(plugin).toHaveBeenCalledOnce();
    expect(transient).not.toHaveBeenCalled();
    expect(scoped).not.toHaveBeenCalled();
  });

  it('refuses to validate a disposed container', async () => {
    const container = new Container();
    await container.dispose();
    await expect(container.validate()).rejects.toThrow(DisposedError);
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
        'm',
        () => {
          throw new Error('m1');
        },
        { lifetime: 'singleton', multi: true },
      )
      .factory(
        'm',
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
        'db',
        () => {
          throw new Error('offline');
        },
        { lifetime: 'transient' },
      )
      .factory('repo', (r) => r.get('db'), { lifetime: 'singleton' })
      .factory('users', (r) => r.get('db'), { lifetime: 'singleton' })
      .factory('a', (r) => r.get('missing'), { lifetime: 'singleton' })
      .factory('b', (r) => r.get('missing'), { lifetime: 'singleton' });
    expect(await failuresOf(container)).toHaveLength(2);
  });

  it('reports a cycle once, however it is reached', async () => {
    const container = new Container()
      .factory('x', (r) => r.get('cy1'), { lifetime: 'singleton' })
      .factory('cy1', (r) => r.get('cy2'), { lifetime: 'singleton' })
      .factory('cy2', (r) => r.get('cy1'), { lifetime: 'singleton' });
    expect(await failuresOf(container)).toHaveLength(1);
  });

  it('stops with DisposedError when the container is disposed meanwhile', async () => {
    let release: () => void = () => undefined;
    const later = vi.fn(() => 1);
    const container = new Container()
      .factory(
        'slow',
        () =>
          new Promise<number>((resolve) => {
            release = () => {
              resolve(1);
            };
          }),
        { lifetime: 'singleton' },
      )
      .factory('later', later, { lifetime: 'singleton' });
    const validation = container.validate();
    const disposal = container.dispose();
    release();
    await expect(validation).rejects.toBeInstanceOf(DisposedError);
    await disposal;
    expect(later).not.toHaveBeenCalled();
  });

  it('accepts an alias to a key that scopes provide, when told about it', async () => {
    const RequestToken = new Token<string>('Request');
    const container = new Container()
      .alias('request', RequestToken)
      .alias('req', 'request')
      .alias('mailer', 'smtp');
    expect(container.createScope().value(RequestToken, 'r1').get('req')).toBe(
      'r1',
    );
    expect(await failuresOf(container)).toHaveLength(2);
    expect(
      await container.validate({ scopeValues: [RequestToken] }).then(
        () => [],
        (e: unknown) =>
          (e as ContainerValidationError).failures.map(({ key }) => key),
      ),
    ).toEqual(['mailer']);
  });
});

describe('Validate scoped services', () => {
  const Request = new Token<{ readonly id: string }>('Request');

  const failuresOf = async (
    container: Container,
    scopeValues: Token<unknown>[] = [Request],
  ): Promise<string[]> => {
    const error = await container.validate({ scoped: true, scopeValues }).then(
      () => undefined,
      (e: unknown) => e,
    );
    if (error === undefined) return [];
    if (!(error instanceof ContainerValidationError)) throw error as Error;
    return error.failures.map(({ error: e }) => (e as Error).message);
  };

  it('is off by default', async () => {
    const factory = vi.fn(() => {
      throw new Error('broken');
    });
    const container = new Container().factory('ctx', factory, {
      lifetime: 'scoped',
    });
    await container.validate();
    expect(factory).not.toHaveBeenCalled();
  });

  it('builds each scoped service once in a scope it then disposes', async () => {
    const disposed: string[] = [];
    const factory = vi.fn((r: { get: Container['get'] }) => ({
      request: r.get(Request),
    }));
    const container = new Container()
      .factory('ctx', factory, {
        lifetime: 'scoped',
        dispose: () => {
          disposed.push('ctx');
        },
      })
      .factory('uses ctx', (r) => r.get('ctx'), { lifetime: 'scoped' })
      .factory('job', () => ({}), { lifetime: 'transient' });
    expect(await failuresOf(container)).toEqual([]);
    expect(factory).toHaveBeenCalledOnce();
    expect(disposed).toEqual(['ctx']);
  });

  it('reports a scoped service with a missing dependency or a failing factory', async () => {
    const container = new Container()
      .factory('repo', (r) => r.get('nothing'), { lifetime: 'scoped' })
      .factory('async', () => Promise.reject(new Error('cannot connect')), {
        lifetime: 'scoped',
      })
      .factory('fine', (r) => r.get(Request), { lifetime: 'scoped' });
    const failures = await failuresOf(container);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatch(/No service is registered for "nothing"/);
    expect(failures[1]).toMatch(/cannot connect/);
  });

  it('reports a scope value it was not told about', async () => {
    const container = new Container().factory('ctx', (r) => r.get(Request), {
      lifetime: 'scoped',
    });
    expect(await failuresOf(container, [])).toEqual([
      expect.stringMatching(/No service is registered for Token\(Request\)/),
    ]);
  });

  it('skips a service that uses a stand-in while it is built', async () => {
    const container = new Container()
      .factory('id', (r) => r.get(Request).id, { lifetime: 'scoped' })
      .factory(
        'wrapped',
        (r) => {
          try {
            return r.get(Request).id;
          } catch (error) {
            throw new Error('could not read', { cause: error });
          }
        },
        { lifetime: 'scoped' },
      )
      .factory('awaits', (r) => Promise.resolve(r.get(Request)), {
        lifetime: 'scoped',
      });
    expect(await failuresOf(container)).toEqual([]);
  });

  it('reports a real disposal failure that comes with a stand-in one', async () => {
    const container = new Container()
      .factory('reads on close', (r) => ({ request: r.get(Request) }), {
        lifetime: 'scoped',
        dispose: (held) => {
          expect(held.request.id).toBeDefined();
        },
      })
      .factory('broken', () => ({}), {
        lifetime: 'scoped',
        dispose: () => {
          throw new Error('close failed');
        },
      });
    expect(await failuresOf(container)).toEqual(['close failed']);
  });

  it('reports the real members of an aggregate a factory throws', async () => {
    const container = new Container().factory(
      'both',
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
      expect.stringMatching(/Could not create "both"/),
    ]);
  });

  it('reports a scope value key with multi registrations', async () => {
    const Plugins = new Token<string>('Plugins');
    const container = new Container()
      .value(Plugins, 'a', { multi: true })
      .factory('broken', (r) => r.get('nothing'), { lifetime: 'scoped' });
    const failures = await failuresOf(container, [Request, Plugins]);
    expect(failures).toEqual([
      expect.stringMatching(/Plugins.*multi registrations/),
      expect.stringMatching(/No service is registered for "nothing"/),
    ]);
  });

  it('reports a failing dispose hook of the throwaway scope', async () => {
    const container = new Container().factory('ctx', () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        throw new Error('close failed');
      },
    });
    expect(await failuresOf(container)).toEqual(['close failed']);
  });
});
