import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Container,
  RegistrationError,
  Token,
} from '../../src/index.js';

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
      .value('route', '/a', { multi: true })
      .value('route', '/b', { multi: true })
      .alias('routes', 'route')
      .factory('router', (r) => r.getAll<string>('routes').join(','));
    expect(container.get('router')).toBe('/a,/b');
  });

  it('refuses to mix multi and single registrations, or use the wrong getter', () => {
    const container = new Container()
      .value('list', 1, { multi: true })
      .value('one', 1);
    expect(() => container.value('list', 2)).toThrow(RegistrationError);
    expect(() => container.value('one', 2, { multi: true })).toThrow(
      RegistrationError,
    );
    expect(() => container.get('list')).toThrow(/getAll/);
    expect(() => container.getAll('one')).toThrow(/Use get/);
  });

  it('detects a cycle through getAll', () => {
    const container = new Container().factory('list', (r) => r.getAll('list'), {
      multi: true,
    });
    expect(() => container.getAll('list')).toThrow(CircularDependencyError);
  });

  it('lets getAll in a scope ignore a scope value registered before the list', () => {
    const container = new Container();
    const scope = container.createScope().value('k', 'scoped');
    container.value('k', 1, { multi: true });
    expect(scope.getAll('k')).toEqual([1]);
  });
});
