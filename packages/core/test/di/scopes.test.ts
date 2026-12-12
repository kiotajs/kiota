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
