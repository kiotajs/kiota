import { describe, expect, it } from 'vitest';
import { Container, RegistrationError } from '../../src/index.js';
import { Resource } from './fixtures.js';
import { key } from '../keys.js';

describe('A second registration', () => {
  it('throws, pointing at override', () => {
    const container = new Container().value(key('k'), 1);
    expect(() => container.value(key('k'), 2)).toThrow(/already registered/);
    expect(() => container.value(key('k'), 2)).toThrow(/override: true/);
  });

  it('throws for a scope value too', () => {
    const scope = new Container().createScope().value(key('id'), 'a');
    expect(() => scope.value(key('id'), 'b')).toThrow(/already registered/);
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
      .factory(key('k'), () => 'real')
      .value(key('k'), 'test double', { override: true });
    expect(container.get(key('k'))).toBe('test double');

    const other = new Container()
      .value(key('k'), 'real')
      .class(key('c'), Resource)
      .alias(key('c'), key('k'), { override: true })
      .factory(key('k'), () => 'built', { override: true });
    expect(other.get(key('c'))).toBe('built');
  });

  it('replaces a whole multi list, and can start a new one', () => {
    const container = new Container()
      .value(key('list'), 1, { multi: true })
      .value(key('list'), 2, { multi: true })
      .value(key('list'), 3, { multi: true, override: true })
      .value(key('list'), 4, { multi: true });
    expect(container.getAll(key('list'))).toEqual([3, 4]);
    const single = new Container()
      .value(key('list'), 1, { multi: true })
      .value(key('list'), 'one', { override: true });
    expect(single.get(key('list'))).toBe('one');
  });

  it('registers as usual when there is nothing to replace', () => {
    const container = new Container().value(key('k'), 1, { override: true });
    expect(container.get(key('k'))).toBe(1);
  });

  it('is refused once a service was resolved', () => {
    const container = new Container().value(key('a'), 1).value(key('b'), 2);
    container.get(key('a'));
    expect(() => container.value(key('b'), 3, { override: true })).toThrow(
      RegistrationError,
    );
    expect(() => container.value(key('b'), 3, { override: true })).toThrow(
      /resolved services already/,
    );
    // A new key is still fine.
    container.value(key('c'), 3, { override: true });
    expect(container.get(key('c'))).toBe(3);
  });

  it('is refused once the container was built, or a list was read', async () => {
    const built = new Container().factory(key('a'), () => 1);
    await built.build();
    expect(() => built.value(key('a'), 2, { override: true })).toThrow(
      /resolved services already/,
    );
    const read = new Container().factory(key('list'), () => 1, { multi: true });
    read.getAll(key('list'));
    expect(() => read.value(key('list'), 2, { override: true })).toThrow(
      /resolved services already/,
    );
  });

  it('disposes what the replaced registration never built, and what the new one did', async () => {
    const built: Resource[] = [];
    const container = new Container()
      .factory(key('r'), () => {
        const resource = new Resource();
        built.push(resource);
        return resource;
      })
      .factory(
        key('r'),
        () => {
          const resource = new Resource();
          built.push(resource);
          return resource;
        },
        { override: true },
      );
    container.get(key('r'));
    await container.dispose();
    expect(built).toHaveLength(1);
    expect(built[0]?.disposed).toBe(true);
  });
});
