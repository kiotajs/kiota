import { describe, expect, it } from 'vitest';
import { Container, RegistrationError } from '../../src/index.js';
import { Resource } from './fixtures.js';

describe('A second registration', () => {
  it('throws, pointing at override', () => {
    const container = new Container().value('k', 1);
    expect(() => container.value('k', 2)).toThrow(/already registered/);
    expect(() => container.value('k', 2)).toThrow(/override: true/);
  });

  it('throws for a scope value too', () => {
    const scope = new Container().createScope().value('id', 'a');
    expect(() => scope.value('id', 'b')).toThrow(/already registered/);
  });

  it('refuses the options the container no longer takes', () => {
    const Legacy = Container as unknown as new (options: unknown) => Container;
    expect(() => new Legacy({ onConflict: 'keep-first' })).toThrow(
      /takes no options.*override: true/,
    );
  });
});

describe('override', () => {
  it('replaces a registration, whatever kind each is', () => {
    const container = new Container()
      .factory('k', () => 'real')
      .value('k', 'test double', { override: true });
    expect(container.get('k')).toBe('test double');

    const other = new Container()
      .value('k', 'real')
      .class('c', Resource)
      .alias('c', 'k', { override: true })
      .factory('k', () => 'built', { override: true });
    expect(other.get('c')).toBe('built');
  });

  it('replaces a whole multi list, and can start a new one', () => {
    const container = new Container()
      .value('list', 1, { multi: true })
      .value('list', 2, { multi: true })
      .value('list', 3, { multi: true, override: true })
      .value('list', 4, { multi: true });
    expect(container.getAll('list')).toEqual([3, 4]);
    const single = new Container()
      .value('list', 1, { multi: true })
      .value('list', 'one', { override: true });
    expect(single.get('list')).toBe('one');
  });

  it('registers as usual when there is nothing to replace', () => {
    const container = new Container().value('k', 1, { override: true });
    expect(container.get('k')).toBe(1);
  });

  it('is refused once a service was resolved', () => {
    const container = new Container().value('a', 1).value('b', 2);
    container.get('a');
    expect(() => container.value('b', 3, { override: true })).toThrow(
      RegistrationError,
    );
    expect(() => container.value('b', 3, { override: true })).toThrow(
      /resolved services already/,
    );
    // A new key is still fine.
    container.value('c', 3, { override: true });
    expect(container.get('c')).toBe(3);
  });

  it('disposes what the replaced registration never built, and what the new one did', async () => {
    const built: Resource[] = [];
    const container = new Container()
      .factory('r', () => {
        const resource = new Resource();
        built.push(resource);
        return resource;
      })
      .factory(
        'r',
        () => {
          const resource = new Resource();
          built.push(resource);
          return resource;
        },
        { override: true },
      );
    container.get('r');
    await container.dispose();
    expect(built).toHaveLength(1);
    expect(built[0]?.disposed).toBe(true);
  });
});
