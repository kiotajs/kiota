import { describe, expect, it, vi } from 'vitest';
import {
  CircularDependencyError,
  Container,
  DisposedError,
  ServiceNotCreatedError,
  type Resolver,
} from '../../src/index.js';
import { Counter, Resource } from './fixtures.js';
import { key } from '../keys.js';

describe('Re-entrancy and async factories', () => {
  it('throws instead of overflowing when a singleton factory re-enters through a captured container', () => {
    const container = new Container();
    container.factory(key('a'), () => container.get(key('a')), {
      lifetime: 'singleton',
    });
    expect(() => container.get(key('a'))).toThrow(CircularDependencyError);
  });

  it('never builds a singleton twice through a lazy getter during construction', () => {
    const factory = vi.fn((r: Resolver) => {
      r.get<{ getA: () => unknown }>(key('b')).getA();
      return {};
    });
    const container = new Container()
      .factory(key('a'), factory, { lifetime: 'singleton' })
      .factory(key('b'), (r) => ({ getA: () => r.get(key('a')) }), {
        lifetime: 'singleton',
      });
    expect(() => container.get(key('a'))).toThrow(CircularDependencyError);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('retries an async singleton whose promise rejected', async () => {
    let calls = 0;
    const container = new Container().factory(
      key('db'),
      () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(calls);
      },
      { lifetime: 'singleton' },
    );
    await expect(container.get(key('db'))).rejects.toThrow(
      ServiceNotCreatedError,
    );
    await expect(container.get(key('db'))).resolves.toBe(2);
    await expect(container.get(key('db'))).resolves.toBe(2);
    expect(calls).toBe(2);
  });

  it('shares one pending promise between concurrent callers', async () => {
    const factory = vi.fn(() => Promise.resolve(new Counter()));
    const container = new Container().factory(key('c'), factory, {
      lifetime: 'scoped',
    });
    const scope = container.createScope();
    const [a, b] = await Promise.all([
      scope.get(key('c')),
      scope.get(key('c')),
    ]);
    expect(a).toBe(b);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('disposes what async factories resolve to, even if still pending', async () => {
    const ready = new Resource();
    const pending = new Resource();
    let release: () => void = () => undefined;
    const container = new Container()
      .factory(key('ready'), () => Promise.resolve(ready), {
        lifetime: 'singleton',
      })
      .factory(
        key('pending'),
        () =>
          new Promise<Resource>((resolve) => {
            release = () => {
              resolve(pending);
            };
          }),
        { lifetime: 'singleton' },
      );
    await container.get(key('ready'));
    void container.get(key('pending'));
    const disposal = container.dispose();
    release();
    await disposal;
    expect(ready.disposed).toBe(true);
    expect(pending.disposed).toBe(true);
  });

  it('rejects a cycle between async factories instead of hanging', async () => {
    const container = new Container()
      .factory(
        key('a'),
        async (r) => {
          await Promise.resolve();
          return r.get(key('b'));
        },
        { lifetime: 'singleton' },
      )
      .factory(
        key('b'),
        async (r) => {
          await Promise.resolve();
          return r.get(key('a'));
        },
        { lifetime: 'singleton' },
      );
    await expect(container.get(key('a'))).rejects.toThrow(
      CircularDependencyError,
    );
  });

  it('throws DisposedError when a factory disposes its own scope', () => {
    const container = new Container();
    const resource = new Resource();
    let scope = container.createScope();
    container.factory(
      key('r'),
      () => {
        void scope.dispose();
        return resource;
      },
      { lifetime: 'scoped' },
    );
    scope = container.createScope();
    expect(() => scope.get(key('r'))).toThrow(DisposedError);
  });

  it('wraps the rejection of a custom thenable like a native promise', async () => {
    const thenable: PromiseLike<never> = {
      then: (_onFulfilled, onRejected) =>
        Promise.reject(new Error('down')).then(undefined, onRejected),
    };
    const container = new Container().factory(key('job'), () => thenable, {
      lifetime: 'singleton',
    });
    const job = container.get<Promise<never>>(key('job'));
    expect(job).toBeInstanceOf(Promise);
    await expect(job).rejects.toThrow(ServiceNotCreatedError);
  });

  it('refuses has() after disposal', async () => {
    const container = new Container().value(key('a'), 1);
    const scope = container.createScope();
    await scope.dispose();
    expect(() => scope.has(key('a'))).toThrow(DisposedError);
    await container.dispose();
    expect(() => container.has(key('a'))).toThrow(DisposedError);
  });

  it('waits on a lazy thenable once, even when observed', async () => {
    let runs = 0;
    const query: PromiseLike<number> = {
      then: (onFulfilled) => {
        runs += 1;
        return Promise.resolve(1).then(onFulfilled);
      },
    };
    const container = new Container().factory(key('query'), () => query, {
      lifetime: 'singleton',
    });
    container.observe(() => undefined);
    await expect(container.get<Promise<number>>(key('query'))).resolves.toBe(1);
    expect(runs).toBe(1);
  });

  it('finds a cycle between async services started side by side', async () => {
    const wait = () => new Promise((resolve) => setImmediate(resolve));
    const container = new Container()
      .factory(key('app'), async (r) =>
        Promise.all([r.get(key('b')), r.get(key('c'))]),
      )
      .factory(key('b'), async (r) => {
        await wait();
        return r.get(key('c'));
      })
      .factory(key('c'), async (r) => {
        await wait();
        return r.get(key('b'));
      });
    const error: unknown = await Promise.resolve(
      container.get(key('app')),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CircularDependencyError);
    expect((error as CircularDependencyError).path).toEqual(
      ['app', 'c', 'b', 'c'].map((name) => key(name)),
    );
  });

  it('shares a slow async service between services started side by side', async () => {
    const wait = () => new Promise((resolve) => setImmediate(resolve));
    const container = new Container()
      .factory(key('app'), async (r) =>
        Promise.all([r.get(key('b')), r.get(key('c'))]),
      )
      .factory(key('b'), async (r) => {
        await wait();
        return r.get(key('shared'));
      })
      .factory(key('c'), async (r) => {
        const shared = await r.get(key('shared'));
        // Built already, though it was started beside this one.
        return [shared, await r.get(key('b'))];
      })
      .factory(key('shared'), async () => {
        await wait();
        return 1;
      });
    expect(await container.get(key('app'))).toEqual([1, [1, 1]]);
  });
});
