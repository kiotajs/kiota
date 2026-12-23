import { describe, expect, it, vi } from 'vitest';
import {
  Container,
  ScopeError,
  ServiceNotCreatedError,
} from '../../src/index.js';
import { Counter } from './fixtures.js';
import { key } from '../keys.js';

describe('Lifetimes', () => {
  it('defaults to singleton', () => {
    const container = new Container()
      .class(Counter)
      .factory(key('counter'), () => new Counter());
    expect(container.get(Counter)).toBe(container.get(Counter));
    expect(container.get(key('counter'))).toBe(container.get(key('counter')));
  });

  it('makes a new transient on every resolution', () => {
    const container = new Container().class(Counter, { lifetime: 'transient' });
    expect(container.get(Counter)).not.toBe(container.get(Counter));
  });

  it('shares a singleton across the container and every scope', () => {
    const factory = vi.fn(() => new Counter());
    const container = new Container().factory(Counter, factory, {
      lifetime: 'singleton',
    });
    const a = container.createScope();
    const b = container.createScope();
    expect(a.get(Counter)).toBe(container.get(Counter));
    expect(b.get(Counter)).toBe(container.get(Counter));
    expect(factory).toHaveBeenCalledOnce();
  });

  it('creates one scoped instance per scope', () => {
    const container = new Container().class(Counter, { lifetime: 'scoped' });
    const a = container.createScope();
    const b = container.createScope();
    expect(a.get(Counter)).toBe(a.get(Counter));
    expect(a.get(Counter)).not.toBe(b.get(Counter));
  });

  it('creates transients inside a scope with access to scoped dependencies', () => {
    const container = new Container()
      .class(Counter, { lifetime: 'scoped' })
      .factory(key('pair'), (r) => [r.get(Counter), r.get(Counter)], {
        lifetime: 'transient',
      });
    const scope = container.createScope();
    const [x, y] = scope.get<Counter[]>(key('pair'));
    expect(x).toBe(y);
    expect(x).toBe(scope.get(Counter));
    expect(scope.get(key('pair'))).not.toBe(scope.get(key('pair')));
  });

  it('refuses scoped services from the root container', () => {
    const container = new Container().class(Counter, { lifetime: 'scoped' });
    expect(() => container.get(Counter)).toThrow(ScopeError);
  });

  it('refuses scoped dependencies of singletons, even inside a scope', () => {
    const container = new Container()
      .class(Counter, { lifetime: 'scoped' })
      .factory(key('cache'), (r) => r.get(Counter), { lifetime: 'singleton' });
    const scope = container.createScope();
    expect(() => scope.get(key('cache'))).toThrow(
      /Counter is scoped.*while resolving Token\(cache\)/,
    );
  });

  it('shares the instance between an alias and its target, per lifetime', () => {
    const container = new Container()
      .class(Counter, { lifetime: 'scoped' })
      .alias(key('counter'), Counter);
    const scope = container.createScope();
    expect(scope.get(key('counter'))).toBe(scope.get(Counter));
  });

  it('does not cache a factory that throws', () => {
    let calls = 0;
    const container = new Container().factory(
      key('flaky'),
      () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return calls;
      },
      { lifetime: 'singleton' },
    );
    expect(() => container.get(key('flaky'))).toThrow(ServiceNotCreatedError);
    expect(container.get(key('flaky'))).toBe(2);
    expect(container.get(key('flaky'))).toBe(2);
  });
});
