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

describe('Registration', () => {
  it('returns a registered value as is', () => {
    const config = { url: 'db://local' };
    const container = new Container().value(ConfigToken, config);
    expect(container.get(ConfigToken)).toBe(config);
  });

  it('supports string and symbol keys', () => {
    const sym = Symbol('port');
    const container = new Container().value('name', 'kiota').value(sym, 8080);
    expect(container.get<string>('name')).toBe('kiota');
    expect(container.get<number>(sym)).toBe(8080);
  });

  it('keeps falsy values', () => {
    const container = new Container().value('zero', 0).value('none', undefined);
    expect(container.get('zero')).toBe(0);
    expect(container.get('none')).toBeUndefined();
  });

  it('builds services with factories that resolve their dependencies', () => {
    const container = new Container()
      .value(ConfigToken, { url: 'db://local' })
      .factory('dsn', (r) => `${r.get(ConfigToken).url}?pool=5`);
    expect(container.get('dsn')).toBe('db://local?pool=5');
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
      .alias('logger', Logger)
      .alias('log', 'logger');
    expect(container.get('log')).toBe(container.get(Logger));
  });

  it('lets an alias be registered before its target', () => {
    const container = new Container().alias('cfg', ConfigToken);
    container.value(ConfigToken, { url: 'x' });
    expect(container.get<Config>('cfg').url).toBe('x');
  });

  it('reports whether a key is registered, following aliases', () => {
    const container = new Container()
      .value('a', 1)
      .alias('b', 'a')
      .alias('dangling', 'missing')
      .alias('loop1', 'loop2')
      .alias('loop2', 'loop1');
    expect(container.has('a')).toBe(true);
    expect(container.has('b')).toBe(true);
    expect(container.has('missing')).toBe(false);
    expect(container.has('dangling')).toBe(false);
    expect(container.has('loop1')).toBe(false);
  });

  it('rejects duplicate keys, self aliases, bad factories and unknown lifetimes', () => {
    const container = new Container().value('a', 1);
    expect(() => container.value('a', 2)).toThrow(RegistrationError);
    expect(() => container.alias('b', 'b')).toThrow(RegistrationError);
    expect(() => container.factory('c', 'nope' as never)).toThrow(
      RegistrationError,
    );
    expect(() => container.class('d', 42 as never)).toThrow(RegistrationError);
    expect(() =>
      container.factory('e', () => 1, { lifetime: 'forever' as Lifetime }),
    ).toThrow(/Unknown lifetime "forever"/);
    expect(container.has('e')).toBe(false);
  });

  it('keeps the internals of a container and a scope private', () => {
    const container = new Container().value('a', 1);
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
  it('refuses keys that are not a string, symbol, Token or class', () => {
    const container = new Container();
    for (const key of [undefined, null, 42, {}, true]) {
      expect(() => container.value(key as never, 1)).toThrow(RegistrationError);
      expect(() =>
        container.factory(key as never, () => 1, { lifetime: 'singleton' }),
      ).toThrow(RegistrationError);
      expect(() => container.alias(key as never, 'x')).toThrow(
        RegistrationError,
      );
      expect(() => container.alias('x', key as never)).toThrow(
        RegistrationError,
      );
      expect(() => container.createScope().value(key as never, 1)).toThrow(
        RegistrationError,
      );
    }
    expect(() => container.value(42 as never, 1)).toThrow(
      'Invalid key <invalid key: 42>. Use a string, a symbol, a Token or a class.',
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
