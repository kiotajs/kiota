import { describe, expect, it, vi } from 'vitest';
import {
  Container,
  DisposedError,
  NotRegisteredError,
  RegistrationError,
  Token,
} from '../../src/index.js';
import { Resource } from './fixtures.js';

describe('Scope values', () => {
  const RequestId = new Token<string>('RequestId');

  it('gives scoped and transient services a value only that scope sees', () => {
    const container = new Container()
      .factory('greeting', (r) => `hello ${r.get(RequestId)}`, {
        lifetime: 'scoped',
      })
      .factory('echo', (r) => r.get(RequestId), { lifetime: 'transient' });
    const one = container.createScope().value(RequestId, 'one');
    const two = container.createScope().value(RequestId, 'two');
    expect(one.get('greeting')).toBe('hello one');
    expect(two.get('greeting')).toBe('hello two');
    expect(two.get('echo')).toBe('two');
    expect(one.has(RequestId)).toBe(true);
    expect(container.has(RequestId)).toBe(false);
  });

  it('keeps scope values out of singletons', () => {
    const container = new Container().factory(
      'single',
      (r) => r.get(RequestId),
      { lifetime: 'singleton' },
    );
    const scope = container.createScope().value(RequestId, 'one');
    expect(() => scope.get('single')).toThrow(NotRegisteredError);
  });

  it('shadows the container and resolves aliases to scope values', () => {
    const container = new Container()
      .value(RequestId, 'default')
      .value('tag', 'root', { multi: true })
      .alias('id', RequestId);
    const scope = container.createScope().value(RequestId, 'scoped');
    expect(scope.get('id')).toBe('scoped');
    expect(container.get('id')).toBe('default');
    expect(scope.getAll('tag')).toEqual(['root']);
    expect(() => scope.value('tag', 'single')).toThrow(/cannot shadow/);
    expect(() => scope.value(RequestId, 'again')).toThrow(RegistrationError);
  });

  it('never disposes a scope value and refuses values after disposal', async () => {
    const resource = new Resource();
    const scope = new Container().createScope().value('r', resource);
    await scope.dispose();
    expect(resource.disposed).toBe(false);
    expect(() => scope.value('other', 1)).toThrow(DisposedError);
  });
});

describe('Disposing open scopes with the container', () => {
  it('disposes open scopes, newest first, before the singletons they use', async () => {
    const order: string[] = [];
    const named = (name: string) => () => ({
      [Symbol.dispose]: () => order.push(name),
    });
    const container = new Container()
      .factory('db', named('db'), { lifetime: 'singleton' })
      .factory('session', named('session'), { lifetime: 'scoped' });
    container.get('db');
    const first = container.createScope();
    first.get('session');
    const second = container.createScope();
    second.get('session');
    await container.dispose();
    expect(order).toEqual(['session', 'session', 'db']);
    expect(() => first.get('session')).toThrow(DisposedError);
  });

  it('skips scopes already disposed and does not dispose them twice', async () => {
    const dispose = vi.fn();
    const container = new Container().factory(
      'session',
      () => ({ [Symbol.dispose]: dispose }),
      { lifetime: 'scoped' },
    );
    const scope = container.createScope();
    scope.get('session');
    await scope.dispose();
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('keeps going when a scope fails and reports its errors with the container', async () => {
    const closed = vi.fn();
    const container = new Container()
      .factory('db', () => ({ [Symbol.dispose]: closed }), {
        lifetime: 'singleton',
      })
      .factory(
        'session',
        () => ({
          [Symbol.dispose]: () => {
            throw new Error('session stuck');
          },
        }),
        { lifetime: 'scoped' },
      );
    container.get('db');
    container.createScope().get('session');
    await expect(container.dispose()).rejects.toThrow('session stuck');
    expect(closed).toHaveBeenCalledOnce();
  });

  it('still disposes an open scope that holds something to dispose', async () => {
    const dispose = vi.fn();
    const container = new Container().factory(
      's',
      () => ({ [Symbol.dispose]: dispose }),
      { lifetime: 'scoped' },
    );
    container.createScope().get('s');
    await container.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('reports a scope error to the caller of scope.dispose only', async () => {
    const container = new Container().factory(
      's',
      () => ({
        [Symbol.dispose]: () => {
          throw new Error('boom');
        },
      }),
      { lifetime: 'scoped' },
    );
    const scope = container.createScope();
    scope.get('s');
    const [fromScope, fromContainer] = await Promise.allSettled([
      scope.dispose(),
      container.dispose(),
    ]);
    expect(fromScope.status).toBe('rejected');
    expect(fromContainer.status).toBe('fulfilled');
  });

  it('still disposes an open scope whose async service resolves to something to dispose', async () => {
    const resource = new Resource();
    const container = new Container().factory(
      'r',
      () => Promise.resolve(resource),
      { lifetime: 'scoped' },
    );
    await container.createScope().get('r');
    await container.dispose();
    expect(resource.disposed).toBe(true);
  });
});

describe('withScope', () => {
  const RequestId = new Token<string>('RequestId');

  it('runs the work in a new scope and disposes it after', async () => {
    const order: string[] = [];
    const container = new Container().factory('r', () => new Resource(order), {
      lifetime: 'scoped',
    });
    let seen: Resource | undefined;
    const result = await container.withScope(async (scope) => {
      seen = scope.get<Resource>('r');
      await Promise.resolve();
      order.push('work');
      return 42;
    });
    expect(result).toBe(42);
    expect(order).toEqual(['work', 'resource']);
    expect(seen?.disposed).toBe(true);
  });

  it('gives the work scope values', async () => {
    const container = new Container().factory(
      'greeting',
      (r) => `hello ${r.get(RequestId)}`,
      { lifetime: 'scoped' },
    );
    const greeting = await container.withScope((scope) =>
      scope.value(RequestId, 'ada').get<string>('greeting'),
    );
    expect(greeting).toBe('hello ada');
  });

  it('disposes the scope when the work throws, and rethrows', async () => {
    const container = new Container().factory('r', () => new Resource(), {
      lifetime: 'scoped',
    });
    let seen: Resource | undefined;
    const failure = new Error('work failed');
    await expect(
      container.withScope((scope) => {
        seen = scope.get<Resource>('r');
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(seen?.disposed).toBe(true);
  });

  it('rejects with the disposal error when only disposal fails', async () => {
    const broken = new Error('close failed');
    const container = new Container().factory('r', () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        throw broken;
      },
    });
    await expect(container.withScope((scope) => scope.get('r'))).rejects.toBe(
      broken,
    );
  });

  it('rejects with both errors when the work and disposal fail', async () => {
    const broken = new Error('close failed');
    const failure = new Error('work failed');
    const container = new Container().factory('r', () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        throw broken;
      },
    });
    const error: unknown = await container
      .withScope((scope) => {
        scope.get('r');
        throw failure;
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([failure, broken]);
    expect((error as AggregateError).cause).toBe(broken);
  });

  it('refuses to start once the container is disposed', async () => {
    const container = new Container();
    await container.dispose();
    const work = vi.fn();
    await expect(container.withScope(work)).rejects.toThrow(DisposedError);
    expect(work).not.toHaveBeenCalled();
  });
});
