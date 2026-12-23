import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Container,
  RegistrationError,
  Token,
} from '../../src/index.js';
import { key } from '../keys.js';

describe('Multi registrations', () => {
  it('collects every multi registration with getAll, in order', () => {
    const Plugins = new Token<string>('Plugins');
    const container = new Container()
      .value(Plugins, 'a', { multi: true })
      .factory(Plugins, () => 'b', { multi: true })
      .factory(Plugins, () => 'c', { lifetime: 'singleton', multi: true });
    expect(container.getAll(Plugins)).toEqual(['a', 'b', 'c']);
    expect(container.has(Plugins)).toBe(true);
    expect(container.getAll(new Token<string>('none'))).toEqual([]);
  });

  it('lets factories read lists through their resolver and aliases', () => {
    const container = new Container()
      .value(key('route'), '/a', { multi: true })
      .value(key('route'), '/b', { multi: true })
      .alias(key('routes'), key('route'))
      .factory(key('router'), (r) => r.getAll<string>(key('routes')).join(','));
    expect(container.get(key('router'))).toBe('/a,/b');
  });

  it('refuses to mix multi and single registrations, or use the wrong getter', () => {
    const container = new Container()
      .value(key('list'), 1, { multi: true })
      .value(key('one'), 1);
    expect(() => container.value(key('list'), 2)).toThrow(RegistrationError);
    expect(() => container.value(key('one'), 2, { multi: true })).toThrow(
      RegistrationError,
    );
    expect(() => container.get(key('list'))).toThrow(/getAll/);
    expect(() => container.getAll(key('one'))).toThrow(/Use get/);
  });

  it('detects a cycle through getAll', () => {
    const container = new Container().factory(
      key('list'),
      (r) => r.getAll(key('list')),
      {
        multi: true,
      },
    );
    expect(() => container.getAll(key('list'))).toThrow(
      CircularDependencyError,
    );
  });

  it('lets getAll in a scope ignore a scope value registered before the list', () => {
    const container = new Container();
    const scope = container.createScope().value(key('k'), 'scoped');
    container.value(key('k'), 1, { multi: true });
    expect(scope.getAll(key('k'))).toEqual([1]);
  });
});
