import { describe, expect, it } from 'vitest';
import {
  Container,
  RegistrationError,
  Token,
  type Lifetime,
} from '../../src/index.js';
import {
  Counter,
  Logger,
  ConsoleLogger,
  ConfigToken,
  type Config,
} from './fixtures.js';
import { key } from '../keys.js';

describe('Registration', () => {
  it('returns a registered value as is', () => {
    const config = { url: 'db://local' };
    const container = new Container().value(ConfigToken, config);
    expect(container.get(ConfigToken)).toBe(config);
  });

  it('keeps falsy values', () => {
    const container = new Container()
      .value(key('zero'), 0)
      .value(key('none'), undefined);
    expect(container.get(key('zero'))).toBe(0);
    expect(container.get(key('none'))).toBeUndefined();
  });

  it('builds services with factories that resolve their dependencies', () => {
    const container = new Container()
      .value(ConfigToken, { url: 'db://local' })
      .factory(key('dsn'), (r) => `${r.get(ConfigToken).url}?pool=5`);
    expect(container.get(key('dsn'))).toBe('db://local?pool=5');
  });

  it('instantiates a class under its own name', () => {
    const container = new Container().class(Counter);
    expect(container.get(Counter)).toBeInstanceOf(Counter);
  });

  it('instantiates a class under an abstract class or token key', () => {
    const LoggerToken = new Token<Logger>('Logger');
    const container = new Container()
      .class(Logger, ConsoleLogger, { lifetime: 'singleton' })
      .class(LoggerToken, ConsoleLogger);
    expect(container.get(Logger).log('hi')).toBe('console: hi');
    expect(container.get(LoggerToken)).toBeInstanceOf(ConsoleLogger);
  });

  it('resolves aliases, including chains, to the same instance', () => {
    const container = new Container()
      .class(Logger, ConsoleLogger, { lifetime: 'singleton' })
      .alias(key('logger'), Logger)
      .alias(key('log'), key('logger'));
    expect(container.get(key('log'))).toBe(container.get(Logger));
  });

  it('lets an alias be registered before its target', () => {
    const container = new Container().alias(key('cfg'), ConfigToken);
    container.value(ConfigToken, { url: 'x' });
    expect(container.get<Config>(key('cfg')).url).toBe('x');
  });

  it('reports whether a key is registered, following aliases', () => {
    const container = new Container()
      .value(key('a'), 1)
      .alias(key('b'), key('a'))
      .alias(key('dangling'), key('missing'))
      .alias(key('loop1'), key('loop2'))
      .alias(key('loop2'), key('loop1'));
    expect(container.has(key('a'))).toBe(true);
    expect(container.has(key('b'))).toBe(true);
    expect(container.has(key('missing'))).toBe(false);
    expect(container.has(key('dangling'))).toBe(false);
    expect(container.has(key('loop1'))).toBe(false);
  });

  it('rejects duplicate keys, self aliases, bad factories and unknown lifetimes', () => {
    const container = new Container().value(key('a'), 1);
    expect(() => container.value(key('a'), 2)).toThrow(RegistrationError);
    expect(() => container.alias(key('b'), key('b'))).toThrow(
      RegistrationError,
    );
    expect(() => container.factory(key('c'), 'nope' as never)).toThrow(
      RegistrationError,
    );
    expect(() => container.class(key('d'), 42 as never)).toThrow(
      RegistrationError,
    );
    expect(() =>
      container.factory(key('e'), () => 1, { lifetime: 'forever' as Lifetime }),
    ).toThrow(/Unknown lifetime "forever"/);
    expect(container.has(key('e'))).toBe(false);
  });

  it('keeps the internals of a container and a scope private', () => {
    const container = new Container().value(key('a'), 1);
    const scope = container.createScope();
    expect(Object.keys(container)).toEqual([]);
    expect(Object.keys(scope)).toEqual([]);
    expect(JSON.stringify(container)).toBe('{}');
    expect(JSON.stringify(scope)).toBe('{}');
  });
});

describe('Typing', () => {
  it('checks registrations against the key type', () => {
    const container = new Container();
    // @ts-expect-error a number is not a Config
    container.value(ConfigToken, 42);
    // @ts-expect-error the factory must build a Config
    container.factory(new Token<Config>('other'), () => 'nope');
    // @ts-expect-error Counter is not a Logger
    container.class(Logger, Counter);
    // @ts-expect-error a Counter alias cannot point at a Logger
    container.alias(Counter, Logger);
    const config: Config = container.get(ConfigToken);
    expect(config).toBe(42);
  });
});

describe('Invalid keys', () => {
  it('refuses keys that are not a Token or a class', () => {
    const container = new Container();
    for (const bad of [undefined, null, 42, {}, true, 'db', Symbol('db')]) {
      expect(() => container.value(bad as never, 1)).toThrow(RegistrationError);
      expect(() =>
        container.factory(bad as never, () => 1, { lifetime: 'singleton' }),
      ).toThrow(RegistrationError);
      expect(() => container.alias(bad as never, key('x'))).toThrow(
        RegistrationError,
      );
      expect(() => container.alias(key('x'), bad as never)).toThrow(
        RegistrationError,
      );
      expect(() => container.createScope().value(bad as never, 1)).toThrow(
        RegistrationError,
      );
    }
    expect(() => container.value('db' as never, 1)).toThrow(
      'Invalid key <invalid key: "db">. Use a Token or a class.',
    );
    expect(() => container.value(42 as never, 1)).toThrow(
      'Invalid key <invalid key: 42>. Use a Token or a class.',
    );
  });

  it('reports an invalid key as not registered when resolving', () => {
    const container = new Container();
    expect(() => container.get(undefined as never)).toThrow(
      'No service is registered for <invalid key: undefined>.',
    );
    expect(container.getOptional(null as never)).toBeUndefined();
    expect(container.has({} as never)).toBe(false);
    expect(container.getAll(7 as never)).toEqual([]);
  });

  it('names an anonymous class key', () => {
    const container = new Container();
    expect(() =>
      container.get(
        (() =>
          class {
            readonly x = 1;
          })(),
      ),
    ).toThrow('No service is registered for <anonymous class>.');
  });
});
