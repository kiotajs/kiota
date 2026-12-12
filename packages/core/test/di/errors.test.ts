import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Container,
  ContainerError,
  NotRegisteredError,
  ServiceNotCreatedError,
} from '../../src/index.js';

describe('Resolution errors', () => {
  it('throws NotRegisteredError with the resolution path', () => {
    const container = new Container().factory('a', (r) => r.get('b'));
    expect(() => container.get('missing')).toThrow(NotRegisteredError);
    expect(() => container.get('a')).toThrow(
      'No service is registered for "b" (while resolving "a").',
    );
  });

  it('detects circular dependencies between factories', () => {
    const container = new Container()
      .factory('a', (r) => r.get('b'))
      .factory('b', (r) => r.get('c'))
      .factory('c', (r) => r.get('a'));
    expect(() => container.get('a')).toThrow(CircularDependencyError);
    expect(() => container.get('a')).toThrow(
      'Circular dependency: "a" -> "b" -> "c" -> "a".',
    );
  });

  it('detects alias cycles', () => {
    const container = new Container().alias('x', 'y').alias('y', 'x');
    expect(() => container.get('x')).toThrow(CircularDependencyError);
  });

  it('allows a factory to resolve lazily after it returns', () => {
    const container = new Container().value('n', 1).factory(
      'self',
      (r) => ({
        again: () => r.get<{ again: unknown }>('self'),
        n: r.get('n'),
      }),
      {
        lifetime: 'singleton',
      },
    );
    const service = container.get<{ again: () => unknown }>('self');
    expect(service.again()).toBe(service);
  });

  it('uses a common base class for every error', () => {
    expect(() => new Container().get('x')).toThrow(ContainerError);
  });
});

describe('A singleton missing a scope value', () => {
  it('hints that the singleton should be scoped', () => {
    const container = new Container()
      .factory('handler', (r) => ({ user: r.get('user') }))
      .factory('outer', (r) => r.get('handler'), { lifetime: 'transient' });
    const scope = container.createScope().value('user', 'ada');
    expect(() => scope.get('outer')).toThrow(
      'No service is registered for "user" (while resolving "outer" -> "handler"). If "user" is a value each scope provides (scope.value), "handler" can\'t see it, since it is a singleton: register "handler" as scoped.',
    );
  });

  it('gives no hint where no singleton is involved', () => {
    const container = new Container()
      .factory('scoped', (r) => r.get('user'), { lifetime: 'scoped' })
      .factory('transient', (r) => r.get('user'), { lifetime: 'transient' });
    const scope = container.createScope();
    for (const resolve of [
      () => scope.get('scoped'),
      () => container.get('transient'),
    ]) {
      expect(resolve).toThrow(NotRegisteredError);
      expect(resolve).not.toThrow(/singleton/);
    }
  });
});

describe('Creation errors and getOptional', () => {
  it('wraps a factory error with the chain that led to it and keeps the cause', () => {
    const cause = new Error('boom');
    const container = new Container()
      .factory('db', () => {
        throw cause;
      })
      .factory('repo', (r) => r.get('db'))
      .factory('service', (r) => r.get('repo'));
    let caught: unknown;
    try {
      container.get('service');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ServiceNotCreatedError);
    const error = caught as ServiceNotCreatedError;
    expect(error.cause).toBe(cause);
    expect(error.key).toBe('db');
    expect(error.message.split('\n')[0]).toBe(
      'Could not create "db" (while resolving "service" -> "repo" -> "db"): boom',
    );
  });

  it('wraps an async factory rejection', async () => {
    const container = new Container().factory('db', () =>
      Promise.reject(new Error('offline')),
    );
    await expect(container.get('db')).rejects.toBeInstanceOf(
      ServiceNotCreatedError,
    );
  });

  it('passes container errors through unwrapped', () => {
    const container = new Container().factory('a', (r) => r.get('missing'));
    expect(() => container.get('a')).toThrow(NotRegisteredError);
  });

  it('returns undefined from getOptional only when nothing is registered', () => {
    const container = new Container()
      .value('zero', 0)
      .factory('broken', () => {
        throw new Error('boom');
      })
      .factory('uses', (r) => r.getOptional<number>('nothing') ?? 42);
    expect(container.getOptional('zero')).toBe(0);
    expect(container.getOptional('nothing')).toBeUndefined();
    expect(container.get('uses')).toBe(42);
    expect(container.createScope().getOptional('nothing')).toBeUndefined();
    expect(() => container.getOptional('broken')).toThrow(
      ServiceNotCreatedError,
    );
  });

  it('throws on alias loops from getOptional, and returns undefined for a dangling alias', () => {
    const container = new Container()
      .alias('a', 'b')
      .alias('b', 'a')
      .alias('dangling', 'missing')
      .factory('uses', (r) => r.getOptional('a'));
    expect(() => container.getOptional('a')).toThrow(CircularDependencyError);
    expect(() => container.get('uses')).toThrow(CircularDependencyError);
    expect(() => container.createScope().getOptional('a')).toThrow(
      CircularDependencyError,
    );
    expect(container.getOptional('dangling')).toBeUndefined();
  });
});
