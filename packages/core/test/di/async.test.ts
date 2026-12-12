import { describe, expect, it, vi } from 'vitest';
import {
  CircularDependencyError,
  Container,
  DisposedError,
  ServiceNotCreatedError,
  type Resolver,
} from '../../src/index.js';
import { Counter, Resource } from './fixtures.js';

describe('Re-entrancy and async factories', () => {
  it('throws instead of overflowing when a singleton factory re-enters through a captured container', () => {
    const container = new Container();
    container.factory('a', () => container.get('a'), { lifetime: 'singleton' });
    expect(() => container.get('a')).toThrow(CircularDependencyError);
  });

  it('never builds a singleton twice through a lazy getter during construction', () => {
    const factory = vi.fn((r: Resolver) => {
      r.get<{ getA: () => unknown }>('b').getA();
      return {};
    });
    const container = new Container()
      .factory('a', factory, { lifetime: 'singleton' })
      .factory('b', (r) => ({ getA: () => r.get('a') }), {
        lifetime: 'singleton',
      });
    expect(() => container.get('a')).toThrow(CircularDependencyError);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('retries an async singleton whose promise rejected', async () => {
    let calls = 0;
    const container = new Container().factory(
      'db',
      () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(calls);
      },
      { lifetime: 'singleton' },
    );
    await expect(container.get('db')).rejects.toThrow(ServiceNotCreatedError);
    await expect(container.get('db')).resolves.toBe(2);
    await expect(container.get('db')).resolves.toBe(2);
    expect(calls).toBe(2);
  });

  it('shares one pending promise between concurrent callers', async () => {
    const factory = vi.fn(() => Promise.resolve(new Counter()));
    const container = new Container().factory('c', factory, {
      lifetime: 'scoped',
    });
    const scope = container.createScope();
    const [a, b] = await Promise.all([scope.get('c'), scope.get('c')]);
    expect(a).toBe(b);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('disposes what async factories resolve to, even if still pending', async () => {
    const ready = new Resource();
    const pending = new Resource();
    let release: () => void = () => undefined;
    const container = new Container()
      .factory('ready', () => Promise.resolve(ready), { lifetime: 'singleton' })
      .factory(
        'pending',
        () =>
          new Promise<Resource>((resolve) => {
            release = () => {
              resolve(pending);
            };
          }),
        { lifetime: 'singleton' },
      );
    await container.get('ready');
    void container.get('pending');
    const disposal = container.dispose();
    release();
    await disposal;
    expect(ready.disposed).toBe(true);
    expect(pending.disposed).toBe(true);
  });

  it('rejects a cycle between async factories instead of hanging', async () => {
    const container = new Container()
      .factory(
        'a',
        async (r) => {
          await Promise.resolve();
          return r.get('b');
        },
        { lifetime: 'singleton' },
      )
      .factory(
        'b',
        async (r) => {
          await Promise.resolve();
          return r.get('a');
        },
        { lifetime: 'singleton' },
      );
    await expect(container.get('a')).rejects.toThrow(CircularDependencyError);
  });

  it('throws DisposedError when a factory disposes its own scope', () => {
    const container = new Container();
    const resource = new Resource();
    let scope = container.createScope();
    container.factory(
      'r',
      () => {
        void scope.dispose();
        return resource;
      },
      { lifetime: 'scoped' },
    );
    scope = container.createScope();
    expect(() => scope.get('r')).toThrow(DisposedError);
  });

  it('wraps the rejection of a custom thenable like a native promise', async () => {
    const thenable: PromiseLike<never> = {
      then: (_onFulfilled, onRejected) =>
        Promise.reject(new Error('down')).then(undefined, onRejected),
    };
    const container = new Container().factory('job', () => thenable, {
      lifetime: 'singleton',
    });
    const job = container.get<Promise<never>>('job');
    expect(job).toBeInstanceOf(Promise);
    await expect(job).rejects.toThrow(ServiceNotCreatedError);
  });

  it('refuses has() after disposal', async () => {
    const container = new Container().value('a', 1);
    const scope = container.createScope();
    await scope.dispose();
    expect(() => scope.has('a')).toThrow(DisposedError);
    await container.dispose();
    expect(() => container.has('a')).toThrow(DisposedError);
  });

  it('waits on a lazy thenable once, even when observed', async () => {
    let runs = 0;
    const query: PromiseLike<number> = {
      then: (onFulfilled) => {
        runs += 1;
        return Promise.resolve(1).then(onFulfilled);
      },
    };
    const container = new Container().factory('query', () => query, {
      lifetime: 'singleton',
    });
    container.observe(() => undefined);
    await expect(container.get<Promise<number>>('query')).resolves.toBe(1);
    expect(runs).toBe(1);
  });
});
