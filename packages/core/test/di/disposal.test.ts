import { describe, expect, it, vi } from 'vitest';
import {
  Container,
  DisposedError,
  RegistrationError,
  type Resolver,
} from '../../src/index.js';
import { Resource } from './fixtures.js';

describe('Disposal', () => {
  it('disposes scoped instances with their scope, newest first', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory('resource', () => new Resource(order), { lifetime: 'scoped' })
      .factory(
        'sync',
        (r) => {
          r.get('resource');
          return { [Symbol.dispose]: () => order.push('sync') };
        },
        { lifetime: 'scoped' },
      );
    const scope = container.createScope();
    scope.get('sync');
    await scope.dispose();
    expect(order).toEqual(['sync', 'resource']);
    expect(() => scope.get('sync')).toThrow(DisposedError);
  });

  it('disposes singletons with the container but never values or transients', async () => {
    const singleton = new Resource();
    const value = new Resource();
    const transient = new Resource();
    const container = new Container()
      .factory('singleton', () => singleton, { lifetime: 'singleton' })
      .value('value', value)
      .factory('transient', () => transient, { lifetime: 'transient' });
    container.get('singleton');
    container.get('value');
    container.get('transient');
    await container.dispose();
    expect(singleton.disposed).toBe(true);
    expect(value.disposed).toBe(false);
    expect(transient.disposed).toBe(false);
  });

  it('disposes an instance once when another singleton returns it', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory('a', () => ({ [Symbol.dispose]: dispose }), {
        lifetime: 'singleton',
      })
      .factory('b', (r) => r.get('a'), { lifetime: 'singleton' });
    expect(container.get('b')).toBe(container.get('a'));
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('never disposes a value, even when a factory returns it', async () => {
    const value = new Resource();
    const container = new Container()
      .value('value', value)
      .factory('sync', (r) => r.get<Resource>('value'), {
        lifetime: 'singleton',
      })
      .factory('async', (r) => Promise.resolve(r.get<Resource>('value')), {
        lifetime: 'singleton',
      })
      .factory('scoped', (r) => r.get<Resource>('value'), {
        lifetime: 'scoped',
      });
    container.get('sync');
    await container.get('async');
    const scope = container.createScope();
    scope.get('scoped');
    await scope.dispose();
    await container.dispose();
    expect(value.disposed).toBe(false);
  });

  it('leaves a singleton that a scoped factory returns to the container', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory('singleton', () => ({ [Symbol.dispose]: dispose }), {
        lifetime: 'singleton',
      })
      .factory('scoped', (r) => r.get('singleton'), { lifetime: 'scoped' });
    const scope = container.createScope();
    scope.get('scoped');
    await scope.dispose();
    expect(dispose).not.toHaveBeenCalled();
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('is idempotent', async () => {
    const dispose = vi.fn();
    const container = new Container().factory(
      'x',
      () => ({ [Symbol.dispose]: dispose }),
      {
        lifetime: 'singleton',
      },
    );
    container.get('x');
    await Promise.all([container.dispose(), container.dispose()]);
    await container[Symbol.asyncDispose]();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('keeps disposing after a failure and reports every failure', async () => {
    const container = new Container();
    const disposed: string[] = [];
    for (const name of ['a', 'b', 'c']) {
      container.factory(
        name,
        () => ({
          [Symbol.dispose]: () => {
            disposed.push(name);
            if (name !== 'b') throw new Error(name);
          },
        }),
        { lifetime: 'singleton' },
      );
      container.get(name);
    }
    await expect(container.dispose()).rejects.toThrow(AggregateError);
    expect(disposed).toEqual(['c', 'b', 'a']);
  });

  it('blocks registration, scopes and resolution after the container is disposed', async () => {
    const container = new Container().value('a', 1);
    const scope = container.createScope();
    await container.dispose();
    expect(() => container.get('a')).toThrow(DisposedError);
    expect(() => scope.get('a')).toThrow(DisposedError);
    expect(() => container.value('b', 2)).toThrow(DisposedError);
    expect(() => container.createScope()).toThrow(DisposedError);
  });

  it('claims nothing for a value whose registration failed', async () => {
    const resource = new Resource();
    const container = new Container().value('k', 1);
    expect(() => container.value('k', resource)).toThrow(RegistrationError);
    container.factory('s', () => resource, { lifetime: 'singleton' });
    container.get('s');
    await container.dispose();
    expect(resource.disposed).toBe(true);
  });
});

describe('Dispose hooks', () => {
  it('closes singletons and scoped services with their hook instead of Symbol.dispose', async () => {
    const closed: string[] = [];
    const container = new Container()
      .factory('pool', () => ({ name: 'pool' }), {
        lifetime: 'singleton',
        dispose: (pool) => {
          closed.push(pool.name);
        },
      })
      .factory('session', () => new Resource(), {
        lifetime: 'scoped',
        dispose: () => {
          closed.push('session');
        },
      });
    container.get('pool');
    const scope = container.createScope();
    const session = scope.get<Resource>('session');
    await scope.dispose();
    await container.dispose();
    expect(closed).toEqual(['session', 'pool']);
    expect(session.disposed).toBe(false);
  });

  it('gives an async factory hook the resolved value, and skips a rejected one', async () => {
    const dispose = vi.fn();
    const container = new Container()
      .factory('db', () => Promise.resolve({ open: true }), {
        lifetime: 'singleton',
        dispose,
      })
      .factory('down', () => Promise.reject(new Error('offline')), {
        lifetime: 'singleton',
        dispose,
      });
    await container.get('db');
    await expect(container.get('down')).rejects.toThrow('offline');
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledWith({ open: true });
  });

  it('runs a hook on primitives, and reports a failing hook', async () => {
    const dispose = vi.fn(() => {
      throw new Error('stuck');
    });
    const container = new Container().factory('port', () => 8080, {
      lifetime: 'singleton',
      dispose,
    });
    container.get('port');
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
      container.factory('t', () => 1, transient),
    ).toThrow(RegistrationError);
    expect(() =>
      container.factory('s', () => 1, {
        lifetime: 'singleton',
        // @ts-expect-error a hook must be a function
        dispose: 'close',
      }),
    ).toThrow(RegistrationError);
  });

  it('keeps an AggregateError a hook threw as one failure', async () => {
    const thrown = new AggregateError([new Error('a'), new Error('b')], 'pool');
    const container = new Container()
      .factory(
        'pool',
        () => ({
          [Symbol.dispose]: () => {
            throw thrown;
          },
        }),
        { lifetime: 'scoped' },
      )
      .factory(
        'db',
        () => ({
          [Symbol.dispose]: () => {
            throw new Error('db');
          },
        }),
        { lifetime: 'singleton' },
      );
    container.get('db');
    container.createScope().get('pool');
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
      .factory('db', closes(order, 'db'), { lifetime: 'singleton' })
      .factory(
        'repo',
        (r) => {
          r.get('db');
          return { [Symbol.dispose]: () => order.push('repo') };
        },
        { lifetime: 'singleton' },
      );
    container.get('repo');
    await container.dispose();
    expect(order).toEqual(['repo', 'db']);
  });

  it('keeps newest first for services that do not use each other', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory('a', closes(order, 'a'), { lifetime: 'singleton' })
      .factory('b', closes(order, 'b'), { lifetime: 'singleton' });
    container.get('a');
    container.get('b');
    await container.dispose();
    expect(order).toEqual(['b', 'a']);
  });

  it('disposes a dependency first reached through a lazy getter before its user, as it is newer', async () => {
    const order: string[] = [];
    const container = new Container()
      .factory('db', closes(order, 'db'), { lifetime: 'singleton' })
      .factory(
        'repo',
        (r) => ({
          db: () => r.get('db'),
          [Symbol.dispose]: () => order.push('repo'),
        }),
        { lifetime: 'singleton' },
      );
    container.get<{ db: () => unknown }>('repo').db();
    await container.dispose();
    expect(order).toEqual(['db', 'repo']);
  });

  it('disposes each of two services that use each other lazily once', async () => {
    const order: string[] = [];
    const lazily = (name: string, other: string) => (r: Resolver) => ({
      other: () => r.get(other),
      [Symbol.dispose]: () => order.push(name),
    });
    const container = new Container()
      .factory('a', lazily('a', 'b'), { lifetime: 'singleton' })
      .factory('b', lazily('b', 'a'), { lifetime: 'singleton' });
    container.get<{ other: () => unknown }>('a').other();
    container.get<{ other: () => unknown }>('b').other();
    await container.dispose();
    expect(order).toEqual(['b', 'a']);
  });
});
