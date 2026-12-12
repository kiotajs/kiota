import type { Key } from '../di/index.js';
import { Token, describeKey } from '../di/token.js';
import {
  check,
  type ValidationIssue,
  type Schema,
  type StandardSchema,
} from './schema.js';

/**
 * Where configuration comes from: names to values, such as `process.env`
 * (all strings) or a parsed JSON file (nested objects, arrays, numbers).
 */
export type ConfigSource = Readonly<Record<string, unknown>>;

/**
 * Sources to read configuration from: one, or a list merged in order, so
 * that a later source overrides an earlier one, such as
 * `[defaults, fileSettings, process.env]`.
 */
export type ConfigSources = ConfigSource | readonly ConfigSource[];

/** Options for `readConfig` and `app.config`. */
export interface ConfigOptions {
  /**
   * Read only this top-level key of the source, such as `'mail'` for
   * `{ mail: { from: '...' } }`: the schema sees its object (an empty one
   * when the key is missing or null), and issue paths start with the key.
   */
  readonly section?: string | undefined;
}

/**
 * How configuration is checked: a Standard Schema of the whole source,
 * such as a Zod object, or a function that takes the source and returns
 * the typed configuration, throwing when it is invalid.
 */
export type ConfigSchema<T> =
  StandardSchema<T> | ((source: ConfigSource) => T | Promise<T>);

/** One problem `readConfig` or `app.config` found. */
export interface ConfigIssue extends ValidationIssue {
  /** The key `app.config` registers the configuration under, when it was from one. */
  readonly key?: string;
}

/**
 * Thrown when configuration doesn't match its schema. Its message lists
 * every issue, such as `PORT: Expected number`, and `issues` holds them.
 */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';

  constructor(
    readonly issues: readonly ConfigIssue[],
    options?: ErrorOptions,
  ) {
    super(
      [
        'The configuration is invalid:',
        ...issues.map((issue) => {
          const where =
            issue.path.length === 0 ? '(root)' : issue.path.join('.');
          const of = issue.key === undefined ? '' : ` (${issue.key})`;
          return `  ${where}: ${issue.message}${of}`;
        }),
      ].join('\n'),
      options,
    );
  }
}

/** Options for `readConfig`. */
export interface ReadConfigOptions extends ConfigOptions {
  /** The source, or sources merged in order, to read. Defaults to `process.env`. */
  readonly from?: ConfigSources;
}

/**
 * A key for configuration that carries how to read it: a `Token` typed
 * from `schema`, so `app.config(key)` registers it, `r.get(key)` returns it
 * and `readConfig(key)` reads it, with no separate type or token to write.
 *
 * @example
 * const Mail = new ConfigKey('Mail', z.object({ host: z.string() }), { section: 'mail' });
 * app.config(Mail);
 * app.container.factory(Mailer, (r) => new Mailer(r.get(Mail)));
 */
export class ConfigKey<T> extends Token<T> {
  /** The top-level key of the source to read, if not the whole source. */
  readonly section: string | undefined;

  constructor(
    description: string,
    readonly schema: ConfigSchema<T>,
    options: ConfigOptions = {},
  ) {
    super(description);
    this.section = options.section;
  }
}

/**
 * Check a source (by default `process.env`) against `schema`, or against
 * the schema and section a `ConfigKey` carries, and return the typed
 * configuration, frozen, or throw a `ConfigError` listing every problem.
 * `schema` is a Standard Schema, such as a Zod object with
 * `z.coerce.number()` for numbers and `.default(...)` for optional
 * settings, or a function of the source. `options.from` takes a source or
 * a list merged first, as `mergeConfig` does; `options.section` reads one
 * top-level key of it.
 *
 * @example
 * const { PORT } = await readConfig(z.object({ PORT: z.coerce.number().default(3000) }));
 */
export async function readConfig<T>(
  schema: ConfigSchema<T> | ConfigKey<T>,
  options: ReadConfigOptions = {},
): Promise<T> {
  const [checked, section] =
    schema instanceof ConfigKey
      ? [schema.schema, options.section ?? schema.section]
      : [schema, options.section];
  const result = await checkEntry(
    mergeConfig(options.from ?? process.env),
    checked,
    section,
  );
  if ('issues' in result) {
    throw new ConfigError(result.issues, { cause: result.cause });
  }
  return result.value;
}

/**
 * Merge configuration sources in order into one, without changing them. A
 * later source's value replaces an earlier one's, except that two plain
 * objects are merged key by key, all the way down, and that `undefined`
 * replaces nothing. Arrays are values like any other: a later one replaces
 * an earlier one whole. A list is always copied, even of one source; a
 * single source (not in a list) is returned as it is. A copy of
 * `process.env` keeps the case of its names, also on Windows, where
 * `process.env` itself ignores it.
 *
 * @example
 * mergeConfig([{ mail: { host: 'localhost', port: 25 } }, { mail: { port: 2525 } }]);
 * // { mail: { host: 'localhost', port: 2525 } }
 */
export function mergeConfig(sources: ConfigSources): ConfigSource {
  if (!Array.isArray(sources)) return sources as ConfigSource;
  let merged: ConfigSource = {};
  for (const source of sources as readonly ConfigSource[]) {
    merged = mergeObjects(merged, source);
  }
  return merged;
}

function mergeObjects(
  base: ConfigSource,
  over: ConfigSource,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) define(merged, key, value);
  for (const [key, value] of Object.entries(over)) {
    if (value === undefined) continue;
    const current = merged[key];
    define(
      merged,
      key,
      isPlainObject(current) && isPlainObject(value)
        ? mergeObjects(current, value)
        : value,
    );
  }
  return merged;
}

// Define rather than assign, so that a `__proto__` key (which JSON.parse
// makes an own property) stays a key and doesn't change the prototype.
function define(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isPlainObject(value: unknown): value is ConfigSource {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Check `source`, or its `section`, against `schema`. A missing or null
 * section is an empty object; one that holds anything but a plain object is an issue.
 */
async function checkEntry<T>(
  source: ConfigSource,
  schema: ConfigSchema<T>,
  section: string | undefined,
): Promise<
  | { readonly value: T }
  | { readonly issues: readonly ValidationIssue[]; readonly cause?: unknown }
> {
  if (section === undefined) {
    return frozen(await check(source, schema as Schema<T>));
  }
  // A missing or empty section (`mail:` alone in YAML is null) has no settings.
  const value = Object.hasOwn(source, section) ? source[section] : undefined;
  if (value != null && !isPlainObject(value)) {
    return {
      issues: [{ message: 'Expected an object of settings', path: [section] }],
    };
  }
  const result = await check(value ?? {}, schema as Schema<T>);
  if (!('issues' in result)) return frozen(result);
  return {
    ...result,
    issues: result.issues.map((issue) => ({
      ...issue,
      path: [section, ...issue.path],
    })),
  };
}

/**
 * A checked value with its plain objects and arrays copied and frozen, all
 * the way down, so that a service can't change settings others share. The
 * copies leave the sources alone; class instances, such as a `URL` a schema
 * made, are kept as they are.
 */
function frozen<R>(result: R): R {
  if (typeof result !== 'object' || result === null || !('value' in result)) {
    return result;
  }
  return { ...result, value: freeze(result.value) };
}

function freeze(value: unknown): unknown {
  if (Array.isArray(value)) return Object.freeze(value.map(freeze));
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> =
    Object.getPrototypeOf(value) === null
      ? (Object.create(null) as Record<string, unknown>)
      : {};
  for (const [key, item] of Object.entries(value))
    define(copy, key, freeze(item));
  return Object.freeze(copy);
}

/** One `app.config` registration, read as the app starts. */
export interface ConfigEntry {
  readonly key: Key;
  readonly schema: ConfigSchema<unknown>;
  readonly section?: string | undefined;
}

/**
 * Read every entry from `source`, and return their values, or throw one
 * `ConfigError` with the issues of all of them.
 */
export async function readEntries(
  entries: readonly ConfigEntry[],
  source: ConfigSource,
): Promise<Map<Key, unknown>> {
  const values = new Map<Key, unknown>();
  const issues: ConfigIssue[] = [];
  const causes: unknown[] = [];
  for (const entry of entries) {
    const result = await checkEntry(source, entry.schema, entry.section);
    if ('issues' in result) {
      const key = describeKey(entry.key);
      issues.push(...result.issues.map((issue) => ({ key, ...issue })));
      if (result.cause !== undefined) causes.push(result.cause);
    } else values.set(entry.key, result.value);
  }
  if (issues.length > 0) {
    throw new ConfigError(
      issues,
      causes.length === 0
        ? undefined
        : {
            cause: causes.length === 1 ? causes[0] : new AggregateError(causes),
          },
    );
  }
  return values;
}
