import { describe, expect, it, vi } from 'vitest';
import {
  Container,
  DisposedError,
  RegistrationError,
  type Resolver,
} from '../../src/index.js';
import { Resource } from './fixtures.js';
import { key } from '../keys.js';

describe('Disposal', () => {
  it('disposes scoped instances with their scope, newest first', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory(key('resource'), () => new Resource(order), {
        lifetime: 'scoped',
      })
      .factory(
        key('sync'),
        (r) => {
          r.get(key('resource'));
          return { [Symbol.dispose]: () => order.push('sync') };
        },
        { lifetime: 'scoped' },
      );
    const scope = container.createScope();
    scope.get(key('sync'));
    await scope.dispose();
    expect(order).toEqual(['sync', 'resource']);
    expect(() => scope.get(key('sync'))).toThrow(DisposedError);
  });

  it('disposes singletons with the container but never values or transients', async () => {
    const singleton = new Resource();
    const value = new Resource();
    const transient = new Resource();
    const container = new Container()
      .factory(key('singleton'), () => singleton, { lifetime: 'singleton' })
      .value(key('value'), value)
      .factory(key('transient'), () => transient, { lifetime: 'transient' });
    container.get(key('singleton'));
    container.get(key('value'));
    container.get(key('transient'));
    await container.dispose();
    expect(singleton.disposed).toBe(true);
    expect(value.disposed).toBe(false);
    expect(transient.disposed).toBe(false);
  });

  it('disposes an instance once when another singleton returns it', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory(key('a'), () => ({ [Symbol.dispose]: dispose }), {
        lifetime: 'singleton',
      })
      .factory(key('b'), (r) => r.get(key('a')), { lifetime: 'singleton' });
    expect(container.get(key('b'))).toBe(container.get(key('a')));
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('never disposes a value, even when a factory returns it', async () => {
    const value = new Resource();
    const container = new Container()
      .value(key('value'), value)
      .factory(key('sync'), (r) => r.get<Resource>(key('value')), {
        lifetime: 'singleton',
      })
      .factory(
        key('async'),
        (r) => Promise.resolve(r.get<Resource>(key('value'))),
        {
          lifetime: 'singleton',
        },
      )
      .factory(key('scoped'), (r) => r.get<Resource>(key('value')), {
        lifetime: 'scoped',
      });
    container.get(key('sync'));
    await container.get(key('async'));
    const scope = container.createScope();
    scope.get(key('scoped'));
    await scope.dispose();
    await container.dispose();
    expect(value.disposed).toBe(false);
  });

  it("never disposes a scope's value, even when a scoped factory returns it", async () => {
    const value = new Resource();
    const container = new Container()
      .factory(key('sync'), (r) => r.get<Resource>(key('value')), {
        lifetime: 'scoped',
      })
      .factory(
        key('async'),
        (r) => Promise.resolve(r.get<Resource>(key('value'))),
        { lifetime: 'scoped' },
      );
    const scope = container.createScope().value(key('value'), value);
    scope.get(key('sync'));
    await scope.get(key('async'));
    await scope.dispose();
    await container.dispose();
    expect(value.disposed).toBe(false);
  });

  it('leaves a singleton that a scoped factory returns to the container', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory(key('singleton'), () => ({ [Symbol.dispose]: dispose }), {
        lifetime: 'singleton',
      })
      .factory(key('scoped'), (r) => r.get(key('singleton')), {
        lifetime: 'scoped',
      });
    const scope = container.createScope();
    scope.get(key('scoped'));
    await scope.dispose();
    expect(dispose).not.toHaveBeenCalled();
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('leaves a singleton alone that a scoped factory with a hook returns, also one nothing disposes', async () => {
    const hook = vi.fn();
    const scoped = { lifetime: 'scoped', dispose: hook } as const;
    const container = new Container()
      .factory(key('sync'), () => ({ name: 'sync' }))
      .factory(key('async'), () => Promise.resolve({ name: 'async' }))
      .factory(key('scoped sync'), (r) => r.get(key('sync')), scoped)
      .factory(
        key('scoped async'),
        async (r) => {
          const instance = await r.get(key('async'));
          return instance;
        },
        scoped,
      );
    for (let request = 1; request <= 2; request += 1) {
      const scope = container.createScope();
      expect(scope.get(key('scoped sync'))).toBe(container.get(key('sync')));
      expect(await scope.get(key('scoped async'))).toEqual({ name: 'async' });
      await scope.dispose();
    }
    await container.dispose();
    expect(hook).not.toHaveBeenCalled();
  });

  it('gives an object back to its pool each time a scope got it', async () => {
    const connection = { name: 'c1' };
    const idle = [connection];
    const container = new Container().factory(
      key<Promise<typeof connection | undefined>>('connection'),
      () => Promise.resolve(idle.pop()),
      {
        lifetime: 'scoped',
        dispose: (one) => {
          if (one !== undefined) idle.push(one);
        },
      },
    );
    for (const request of [1, 2, 3]) {
      const scope = container.createScope();
      expect(await scope.get(key('connection')), String(request)).toBe(
        connection,
      );
      expect(idle).toEqual([]);
      await scope.dispose();
      expect(idle).toEqual([connection]);
    }
  });

  it("gives an object back to its pool after it was a scope's value", async () => {
    const connection = { name: 'c1' };
    const giveBack = vi.fn();
    const container = new Container().factory(key('pooled'), () => connection, {
      lifetime: 'scoped',
      dispose: giveBack,
    });
    const first = container.createScope().value(key('value'), connection);
    first.get(key('pooled'));
    await first.dispose();
    expect(giveBack).not.toHaveBeenCalled();
    const second = container.createScope();
    second.get(key('pooled'));
    await second.dispose();
    expect(giveBack).toHaveBeenCalledOnce();
  });

  it('never disposes a value registered after a scope got it', async () => {
    let closed = 0;
    const shared = { [Symbol.dispose]: () => (closed += 1) };
    const container = new Container().factory(key('made'), () => shared, {
      lifetime: 'scoped',
    });
    const first = container.createScope();
    first.get(key('made'));
    container.value(key('value'), shared);
    await first.dispose();
    expect(closed).toBe(1);
    const second = container.createScope();
    second.get(key('made'));
    await second.dispose();
    expect(closed).toBe(1);
  });

  it('is idempotent', async () => {
    const dispose = vi.fn();
    const container = new Container().factory(
      key('x'),
      () => ({ [Symbol.dispose]: dispose }),
      {
        lifetime: 'singleton',
      },
    );
    container.get(key('x'));
    await Promise.all([container.dispose(), container.dispose()]);
    await container[Symbol.asyncDispose]();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('keeps disposing after a failure and reports every failure', async () => {
    const container = new Container();
    const disposed: string[] = [];
    for (const name of ['a', 'b', 'c']) {
      container.factory(
        key(name),
        () => ({
          [Symbol.dispose]: () => {
            disposed.push(name);
            if (name !== 'b') throw new Error(name);
          },
        }),
        { lifetime: 'singleton' },
      );
      container.get(key(name));
    }
    await expect(container.dispose()).rejects.toThrow(AggregateError);
    expect(disposed).toEqual(['c', 'b', 'a']);
  });

  it('blocks registration, scopes and resolution after the container is disposed', async () => {
    const container = new Container().value(key('a'), 1);
    const scope = container.createScope();
    await container.dispose();
    expect(() => container.get(key('a'))).toThrow(DisposedError);
    expect(() => scope.get(key('a'))).toThrow(DisposedError);
    expect(() => container.value(key('b'), 2)).toThrow(DisposedError);
    expect(() => container.createScope()).toThrow(DisposedError);
  });

  it('claims nothing for a value whose registration failed', async () => {
    const resource = new Resource();
    const container = new Container().value(key('k'), 1);
    expect(() => container.value(key('k'), resource)).toThrow(
      RegistrationError,
    );
    container.factory(key('s'), () => resource, { lifetime: 'singleton' });
    container.get(key('s'));
    await container.dispose();
    expect(resource.disposed).toBe(true);
  });
});

describe('Dispose hooks', () => {
  it('closes singletons and scoped services with their hook instead of Symbol.dispose', async () => {
    const closed: string[] = [];
    const container = new Container()
      .factory(key<{ name: string }>('pool'), () => ({ name: 'pool' }), {
        lifetime: 'singleton',
        dispose: (pool) => {
          closed.push(pool.name);
        },
      })
      .factory(key('session'), () => new Resource(), {
        lifetime: 'scoped',
        dispose: () => {
          closed.push('session');
        },
      });
    container.get(key('pool'));
    const scope = container.createScope();
    const session = scope.get<Resource>(key('session'));
    await scope.dispose();
    await container.dispose();
    expect(closed).toEqual(['session', 'pool']);
    expect(session.disposed).toBe(false);
  });

  it('gives an async factory hook the resolved value, and skips a rejected one', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory(key('db'), () => Promise.resolve({ open: true }), {
        lifetime: 'singleton',
        dispose,
      })
      .factory(key('down'), () => Promise.reject(new Error('offline')), {
        lifetime: 'singleton',
        dispose,
      });
    await container.get(key('db'));
    await expect(container.get(key('down'))).rejects.toThrow('offline');
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledWith({ open: true });
  });

  it('runs a hook on primitives, and reports a failing hook', async () => {
    const dispose = vi.fn(() => {
      throw new Error('stuck');
    });
    const container = new Container().factory(key('port'), () => 8080, {
      lifetime: 'singleton',
      dispose,
    });
    container.get(key('port'));
    await expect(container.dispose()).rejects.toThrow('stuck');
    expect(dispose).toHaveBeenCalledWith(8080);
  });

  it('refuses a hook on a transient, and a hook that is not a function', () => {
    const container = new Container();
    const transient = {
      lifetime: 'transient',
      dispose: () => undefined,
    } as const;
    expect(() =>
      // @ts-expect-error transients cannot have a dispose hook
      container.factory(key('t'), () => 1, transient),
    ).toThrow(RegistrationError);
    expect(() =>
      // @ts-expect-error a hook must be a function
      container.factory(key('s'), () => 1, {
        lifetime: 'singleton',
        dispose: 'close',
      }),
    ).toThrow(RegistrationError);
  });

  it('keeps an AggregateError a hook threw as one failure', async () => {
    const thrown = new AggregateError([new Error('a'), new Error('b')], 'pool');
    const container = new Container()
      .factory(
        key('pool'),
        () => ({
          [Symbol.dispose]: () => {
            throw thrown;
          },
        }),
        { lifetime: 'scoped' },
      )
      .factory(
        key('db'),
        () => ({
          [Symbol.dispose]: () => {
            throw new Error('db');
          },
        }),
        { lifetime: 'singleton' },
      );
    container.get(key('db'));
    container.createScope().get(key('pool'));
    const error = await container.dispose().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([thrown, new Error('db')]);
  });
});

describe('Disposal order', () => {
  const closes = (order: string[], name: string) => () => ({
    [Symbol.dispose]: () => order.push(name),
  });

  it('disposes newest first, so a service closes before what its factory resolved', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory(key('db'), closes(order, 'db'), { lifetime: 'singleton' })
      .factory(
        key('repo'),
        (r) => {
          r.get(key('db'));
          return { [Symbol.dispose]: () => order.push('repo') };
        },
        { lifetime: 'singleton' },
      );
    container.get(key('repo'));
    await container.dispose();
    expect(order).toEqual(['repo', 'db']);
  });

  it('keeps newest first for services that do not use each other', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory(key('a'), closes(order, 'a'), { lifetime: 'singleton' })
      .factory(key('b'), closes(order, 'b'), { lifetime: 'singleton' });
    container.get(key('a'));
    container.get(key('b'));
    await container.dispose();
    expect(order).toEqual(['b', 'a']);
  });

  it('disposes a dependency first reached through a lazy getter before its user, as it is newer', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory(key('db'), closes(order, 'db'), { lifetime: 'singleton' })
      .factory(
        key('repo'),
        (r) => ({
          db: () => r.get(key('db')),
          [Symbol.dispose]: () => order.push('repo'),
        }),
        { lifetime: 'singleton' },
      );
    container.get<{ db: () => unknown }>(key('repo')).db();
    await container.dispose();
    expect(order).toEqual(['db', 'repo']);
  });

  it('disposes each of two services that use each other lazily once', async () => {
    const order: string[] = [];
    const lazily = (name: string, other: string) => (r: Resolver) => ({
      other: () => r.get(key(other)),
      [Symbol.dispose]: () => order.push(name),
    });
    const container = new Container()
      .factory(key('a'), lazily('a', 'b'), { lifetime: 'singleton' })
      .factory(key('b'), lazily('b', 'a'), { lifetime: 'singleton' });
    container.get<{ other: () => unknown }>(key('a')).other();
    container.get<{ other: () => unknown }>(key('b')).other();
    await container.dispose();
    expect(order).toEqual(['b', 'a']);
  });
});
