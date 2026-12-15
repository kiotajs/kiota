import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ApplicationError,
  ConfigError,
  ConfigKey,
  Token,
  mergeConfig,
  readConfig,
  type Module,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Db = z.object({
  DATABASE_URL: z.url(),
  DATABASE_POOL: z.coerce.number().int().default(5),
});
type DbConfig = z.infer<typeof Db>;
const DbConfig = new Token<DbConfig>('DbConfig');

class Database {
  constructor(readonly config: DbConfig) {}
}

const database: Module = (app) => {
  app
    .config(DbConfig, Db)
    .container.factory(Database, (r) => new Database(r.get(DbConfig)), {
      lifetime: 'singleton',
    });
  app.get('/pool', ({ scope }) => scope.get(Database).config.DATABASE_POOL);
};

describe('readConfig', () => {
  it('returns the typed configuration, with defaults', async () => {
    expect(
      await readConfig(Db, { from: { DATABASE_URL: 'postgres://db/app' } }),
    ).toEqual({ DATABASE_URL: 'postgres://db/app', DATABASE_POOL: 5 });
  });

  it('reads process.env by default', async () => {
    process.env.KIOTA_TEST_PORT = '8080';
    try {
      const { KIOTA_TEST_PORT } = await readConfig(
        z.object({ KIOTA_TEST_PORT: z.coerce.number() }),
      );
      expect(KIOTA_TEST_PORT).toBe(8080);
    } finally {
      delete process.env.KIOTA_TEST_PORT;
    }
  });

  it('throws a ConfigError listing every problem', async () => {
    const error = await readConfig(Db, {
      from: { DATABASE_POOL: 'many' },
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    const { issues, message } = error as ConfigError;
    expect(issues.map((issue) => issue.path)).toEqual([
      ['DATABASE_URL'],
      ['DATABASE_POOL'],
    ]);
    expect(message).toMatch(
      /^The configuration is invalid:\n {2}DATABASE_URL: /,
    );
    expect(message).toContain('\n  DATABASE_POOL: ');
  });

  it('takes a parse function, whose error becomes the issue and the cause', async () => {
    const thrown = new Error('PORT is required');
    const error = await readConfig(
      (source) => {
        if (source.PORT === undefined) throw thrown;
        return Number(source.PORT);
      },
      { from: {} },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({
      issues: [{ message: 'PORT is required', path: [] }],
      cause: thrown,
    });
    expect((error as Error).message).toContain('(root): PORT is required');
  });
});

describe('app.config', () => {
  it('registers the checked configuration as the app starts', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      config: { DATABASE_URL: 'postgres://db/app', DATABASE_POOL: '10' },
    }).install(database);
    await app.start();

    expect(app.container.get(DbConfig)).toEqual({
      DATABASE_URL: 'postgres://db/app',
      DATABASE_POOL: 10,
    });
    expect((await engine.get('/pool')).body).toBe(10);
  });

  it('fails start with every key’s problems, before the engine starts', async () => {
    const engine = new FakeEngine();
    const Port = new Token<number>('Port');
    const app = new Application(engine, { config: { PORT: 'x' } })
      .install(database)
      .config(Port, (source) => {
        const port = Number(source.PORT);
        if (Number.isNaN(port)) throw new Error('PORT must be a number');
        return port;
      });

    const error = await app.start().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).issues).toEqual([
      expect.objectContaining({
        key: 'Token(DbConfig)',
        path: ['DATABASE_URL'],
      }),
      { key: 'Token(Port)', message: 'PORT must be a number', path: [] },
    ]);
    expect((error as Error).message).toContain(
      '(root): PORT must be a number (Token(Port))',
    );
    expect(engine.events).not.toContain('engine start');
  });

  it('takes the same configuration twice, as modules that share it do', async () => {
    const Shared = new ConfigKey('Shared', z.object({ REGION: z.string() }));
    const read: string[] = [];
    const one: Module = (app) => {
      app.config(Shared).onStart(() => {
        read.push(`one ${app.container.get(Shared).REGION}`);
      });
    };
    const two: Module = (app) => {
      app.config(Shared).onStart(() => {
        read.push(`two ${app.container.get(Shared).REGION}`);
      });
    };
    await using app = new Application(new FakeEngine(), {
      config: { DATABASE_URL: 'postgres://db/app', REGION: 'eu' },
    })
      .install(one)
      .install(two)
      .install(database)
      .config(DbConfig, Db);
    await app.start();
    expect(read).toEqual(['one eu', 'two eu']);
  });

  it('refuses another schema or section for one key, and changes after start', async () => {
    const app = new Application(new FakeEngine(), {
      config: { DATABASE_URL: 'postgres://db/app' },
    }).install(database);
    expect(() => app.config(DbConfig, Db.extend({}))).toThrow(
      /already registered, with another schema or section/,
    );
    expect(() => app.config(DbConfig, Db, { section: 'db' })).toThrow(
      ApplicationError,
    );
    await app.start();
    expect(() => app.config(new Token('Other'), Db)).toThrow(ApplicationError);
    await app.stop();
  });
});

describe('mergeConfig', () => {
  it('merges plain objects all the way down, a later source winning', () => {
    const file = { mail: { host: 'localhost', port: 25 }, origins: ['a', 'b'] };
    expect(
      mergeConfig([file, { mail: { port: 2525 }, origins: ['c'] }]),
    ).toEqual({ mail: { host: 'localhost', port: 2525 }, origins: ['c'] });
    expect(file).toEqual({
      mail: { host: 'localhost', port: 25 },
      origins: ['a', 'b'],
    });
  });

  it('lets undefined replace nothing, so an unset variable keeps the earlier value', () => {
    expect(
      mergeConfig([
        { mail: { from: 'a@x.test' } },
        { mail: { from: undefined } },
      ]),
    ).toEqual({ mail: { from: 'a@x.test' } });
  });

  it('replaces an object with a non-object and the other way round', () => {
    expect(mergeConfig([{ a: { b: 1 } }, { a: 'flat' }])).toEqual({
      a: 'flat',
    });
    expect(mergeConfig([{ a: 'flat' }, { a: { b: 1 } }])).toEqual({
      a: { b: 1 },
    });
    const date = new Date(0);
    expect(mergeConfig([{ a: { b: 1 } }, { a: date }])).toEqual({ a: date });
  });

  it('keeps a __proto__ key as data', () => {
    const merged = mergeConfig([
      {},
      JSON.parse('{"__proto__": {"polluted": true}}') as Record<
        string,
        unknown
      >,
    ]);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(Object.hasOwn(merged, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('throws a ConfigError for sources that contain themselves on the same path', () => {
    const cyclic = (): Record<string, unknown> => {
      const mail: Record<string, unknown> = { port: 25 };
      mail.self = mail;
      return { mail };
    };
    expect(() => mergeConfig([cyclic(), cyclic()])).toThrow(
      expect.objectContaining({
        name: 'ConfigError',
        issues: [{ message: 'Contains itself', path: ['mail', 'self'] }],
      }),
    );
  });

  it('returns a single source as it is, and copies a list of one', () => {
    const source = { A: '1', B: undefined };
    expect(mergeConfig(source)).toBe(source);
    const copied = mergeConfig([source]);
    expect(copied).not.toBe(source);
    expect(Object.keys(copied)).toEqual(['A']);
  });
});

describe('structured sources', () => {
  const Mail = z.object({
    host: z.string(),
    port: z.coerce.number().default(25),
  });
  type Mail = z.infer<typeof Mail>;
  const MailConfig = new Token<Mail>('MailConfig');

  it('reads a section of layered sources', async () => {
    const file = { mail: { host: 'smtp.test', port: 587 } };
    const env = { mail: { port: process.env.KIOTA_TEST_UNSET_PORT } };
    expect(
      await readConfig(Mail, { from: [file, env], section: 'mail' }),
    ).toEqual({
      host: 'smtp.test',
      port: 587,
    });
  });

  it('gives a missing or null section an empty object, so defaults apply', async () => {
    const Defaults = z.object({ port: z.number().default(25) });
    expect(await readConfig(Defaults, { from: {}, section: 'mail' })).toEqual({
      port: 25,
    });
    expect(
      await readConfig(Defaults, { from: { mail: null }, section: 'mail' }),
    ).toEqual({ port: 25 });
  });

  it('starts issue paths with the section, and refuses a non-object section', async () => {
    const error = await readConfig(Mail, {
      from: { mail: { port: 'x' } },
      section: 'mail',
    }).catch((e: unknown) => e);
    expect((error as ConfigError).issues.map((issue) => issue.path)).toEqual([
      ['mail', 'host'],
      ['mail', 'port'],
    ]);

    const flat = await readConfig(Mail, {
      from: { mail: 'smtp://x' },
      section: 'mail',
    }).catch((e: unknown) => e);
    expect((flat as ConfigError).issues).toEqual([
      { message: 'Expected an object of settings', path: ['mail'] },
    ]);
  });

  it('registers sections of the app’s merged sources', async () => {
    const engine = new FakeEngine();
    const Origins = new Token<string[]>('Origins');
    await using app = new Application(engine, {
      config: [
        { mail: { host: 'localhost' }, cors: { origins: ['a'] } },
        { mail: { host: 'smtp.test' } },
      ],
    })
      .config(MailConfig, Mail, { section: 'mail' })
      .config(
        Origins,
        z.object({ origins: z.array(z.string()) }).transform((c) => c.origins),
        { section: 'cors' },
      );
    await app.start();
    expect(app.container.get(MailConfig)).toEqual({
      host: 'smtp.test',
      port: 25,
    });
    expect(app.container.get(Origins)).toEqual(['a']);
  });

  it('reports a section’s issues with its key', async () => {
    const app = new Application(new FakeEngine(), { config: {} }).config(
      MailConfig,
      Mail,
      { section: 'mail' },
    );
    const error = await app.start().catch((e: unknown) => e);
    expect((error as ConfigError).issues).toEqual([
      expect.objectContaining({
        key: 'Token(MailConfig)',
        path: ['mail', 'host'],
      }),
    ]);
    expect((error as Error).message).toContain('mail.host: ');
  });
});

describe('ConfigKey', () => {
  const Mail = new ConfigKey(
    'Mail',
    z.object({ host: z.string(), port: z.coerce.number().default(25) }),
    { section: 'mail' },
  );

  it('is a token typed from its schema, registered by app.config(key)', async () => {
    await using app = new Application(new FakeEngine(), {
      config: { mail: { host: 'smtp.test' } },
    }).config(Mail);
    await app.start();
    const mail: { host: string; port: number } = app.container.get(Mail);
    expect(mail).toEqual({ host: 'smtp.test', port: 25 });
    expect(String(Mail)).toBe('Token(Mail)');
  });

  it('is read by readConfig, whose section option overrides the key’s', async () => {
    expect(await readConfig(Mail, { from: { mail: { host: 'a' } } })).toEqual({
      host: 'a',
      port: 25,
    });
    expect(
      await readConfig(Mail, {
        from: { smtp: { host: 'b' } },
        section: 'smtp',
      }),
    ).toEqual({ host: 'b', port: 25 });
  });

  it('reports issues under the key', async () => {
    const app = new Application(new FakeEngine(), { config: {} }).config(Mail);
    const error = await app.start().catch((e: unknown) => e);
    expect((error as ConfigError).issues).toEqual([
      expect.objectContaining({ key: 'Token(Mail)', path: ['mail', 'host'] }),
    ]);
  });

  it('refuses app.config without a schema for any other key', () => {
    const app = new Application(new FakeEngine());
    const config = app.config.bind(app) as (key: unknown) => unknown;
    expect(() => config(new Token('Plain'))).toThrow(
      /Token\(Plain\) needs a schema/,
    );
  });
});

describe('frozen configuration', () => {
  it('freezes plain objects and arrays all the way down', async () => {
    const value = await readConfig(
      (source) => source as { mail: { hosts: string[] } },
      { from: [{ mail: { hosts: ['a'] } }, {}] },
    );
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.mail)).toBe(true);
    expect(Object.isFrozen(value.mail.hosts)).toBe(true);
    expect(() => {
      value.mail.hosts.push('b');
    }).toThrow(TypeError);
  });

  it('leaves the sources and class instances alone', async () => {
    const source = { mail: { url: new URL('smtp://x') } };
    const value = await readConfig((s) => s as typeof source, { from: source });
    expect(value).not.toBe(source);
    expect(Object.isFrozen(source)).toBe(false);
    expect(Object.isFrozen(source.mail)).toBe(false);
    expect(value.mail.url).toBe(source.mail.url);
    expect(Object.isFrozen(value.mail.url)).toBe(false);
  });

  it('reports a value that contains itself as an issue, not a RangeError', async () => {
    const source: Record<string, unknown> = { mail: { hosts: ['a'] } };
    (source.mail as Record<string, unknown>).self = source.mail;
    const error = await readConfig((s) => s, { from: source }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).issues).toEqual([
      { message: 'Contains itself', path: ['mail', 'self'] },
    ]);
    const inSection = await readConfig((s) => s, {
      from: source,
      section: 'mail',
    }).catch((e: unknown) => e);
    expect((inSection as ConfigError).issues).toEqual([
      { message: 'Contains itself', path: ['mail', 'self'] },
    ]);
  });

  it('copies a value shared by two keys, which is not a cycle', async () => {
    const hosts = ['a'];
    const value = await readConfig((s) => s as { a: string[]; b: string[] }, {
      from: { a: hosts, b: hosts },
    });
    expect(value).toEqual({ a: ['a'], b: ['a'] });
  });

  it('freezes what app.config registers', async () => {
    await using app = new Application(new FakeEngine(), {
      config: { DATABASE_URL: 'postgres://db/app' },
    }).install(database);
    await app.start();
    expect(Object.isFrozen(app.container.get(DbConfig))).toBe(true);
  });
});
