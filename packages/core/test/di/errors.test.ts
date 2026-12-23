import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Container,
  ContainerError,
  NotRegisteredError,
  ServiceNotCreatedError,
} from '../../src/index.js';
import { key } from '../keys.js';

describe('Resolution errors', () => {
  it('throws NotRegisteredError with the resolution path', () => {
    const container = new Container().factory(key('a'), (r) => r.get(key('b')));
    expect(() => container.get(key('missing'))).toThrow(NotRegisteredError);
    expect(() => container.get(key('a'))).toThrow(
      'No service is registered for Token(b) (while resolving Token(a)).',
    );
  });

  it('detects circular dependencies between factories', () => {
    const container = new Container()
      .factory(key('a'), (r) => r.get(key('b')))
      .factory(key('b'), (r) => r.get(key('c')))
      .factory(key('c'), (r) => r.get(key('a')));
    expect(() => container.get(key('a'))).toThrow(CircularDependencyError);
    expect(() => container.get(key('a'))).toThrow(
      'Circular dependency: Token(a) -> Token(b) -> Token(c) -> Token(a).',
    );
  });

  it('detects alias cycles', () => {
    const container = new Container()
      .alias(key('x'), key('y'))
      .alias(key('y'), key('x'));
    expect(() => container.get(key('x'))).toThrow(CircularDependencyError);
  });

  it('allows a factory to resolve lazily after it returns', () => {
    const container = new Container().value(key('n'), 1).factory(
      key('self'),
      (r) => ({
        again: () => r.get<{ again: unknown }>(key('self')),
        n: r.get(key('n')),
      }),
      {
        lifetime: 'singleton',
      },
    );
    const service = container.get<{ again: () => unknown }>(key('self'));
    expect(service.again()).toBe(service);
  });

  it('uses a common base class for every error', () => {
    expect(() => new Container().get(key('x'))).toThrow(ContainerError);
  });
});

describe('A singleton missing a scope value', () => {
  it('hints that the singleton should be scoped', () => {
    const container = new Container()
      .factory(key('handler'), (r) => ({ user: r.get(key('user')) }))
      .factory(key('outer'), (r) => r.get(key('handler')), {
        lifetime: 'transient',
      });
    const scope = container.createScope().value(key('user'), 'ada');
    expect(() => scope.get(key('outer'))).toThrow(
      "No service is registered for Token(user) (while resolving Token(outer) -> Token(handler)). If Token(user) is a value each scope provides (scope.value), Token(handler) can't see it, since it is a singleton: register Token(handler) as scoped.",
    );
  });

  it('gives no hint where no singleton is involved', () => {
    const container = new Container()
      .factory(key('scoped'), (r) => r.get(key('user')), { lifetime: 'scoped' })
      .factory(key('transient'), (r) => r.get(key('user')), {
        lifetime: 'transient',
      });
    const scope = container.createScope();
    for (const resolve of [
      () => scope.get(key('scoped')),
      () => container.get(key('transient')),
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
      .factory(key('db'), () => {
        throw cause;
      })
      .factory(key('repo'), (r) => r.get(key('db')))
      .factory(key('service'), (r) => r.get(key('repo')));
    let caught: unknown;
    try {
      container.get(key('service'));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ServiceNotCreatedError);
    const error = caught as ServiceNotCreatedError;
    expect(error.cause).toBe(cause);
    expect(error.key).toBe(key('db'));
    expect(error.message.split('\n')[0]).toBe(
      'Could not create Token(db) (while resolving Token(service) -> Token(repo) -> Token(db)): boom',
    );
  });

  it('wraps an async factory rejection', async () => {
    const container = new Container().factory(key('db'), () =>
      Promise.reject(new Error('offline')),
    );
    await expect(container.get(key('db'))).rejects.toBeInstanceOf(
      ServiceNotCreatedError,
    );
  });

  it('passes container errors through unwrapped', () => {
    const container = new Container().factory(key('a'), (r) =>
      r.get(key('missing')),
    );
    expect(() => container.get(key('a'))).toThrow(NotRegisteredError);
  });

  it('returns undefined from getOptional only when nothing is registered', () => {
    const container = new Container()
      .value(key('zero'), 0)
      .factory(key('broken'), () => {
        throw new Error('boom');
      })
      .factory(key('uses'), (r) => r.getOptional<number>(key('nothing')) ?? 42);
    expect(container.getOptional(key('zero'))).toBe(0);
    expect(container.getOptional(key('nothing'))).toBeUndefined();
    expect(container.get(key('uses'))).toBe(42);
    expect(container.createScope().getOptional(key('nothing'))).toBeUndefined();
    expect(() => container.getOptional(key('broken'))).toThrow(
      ServiceNotCreatedError,
    );
  });

  it('throws on alias loops from getOptional, and returns undefined for a dangling alias', () => {
    const container = new Container()
      .alias(key('a'), key('b'))
      .alias(key('b'), key('a'))
      .alias(key('dangling'), key('missing'))
      .factory(key('uses'), (r) => r.getOptional(key('a')));
    expect(() => container.getOptional(key('a'))).toThrow(
      CircularDependencyError,
    );
    expect(() => container.get(key('uses'))).toThrow(CircularDependencyError);
    expect(() => container.createScope().getOptional(key('a'))).toThrow(
      CircularDependencyError,
    );
    expect(container.getOptional(key('dangling'))).toBeUndefined();
  });
});
