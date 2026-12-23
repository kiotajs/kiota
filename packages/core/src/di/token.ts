/**
 * A typed identifier for a service that has no class of its own, such as a
 * configuration object, a primitive, or an interface implementation.
 *
 * Two tokens are different keys even when they share a description.
 */
export class Token<T> {
  /** Carries the service type at compile time only; never set at runtime. */
  declare protected readonly type: T;

  constructor(readonly description: string) {}

  toString(): string {
    return `Token(${this.description})`;
  }
}

/** Any class, abstract or not, whatever its constructor takes: usable as a key. */
export type AbstractConstructor<T> = abstract new (...args: never[]) => T;

/**
 * A class that can be built, whose constructor takes `A`: any arguments
 * unless given, and none for `Constructor<T, []>`.
 */
export type Constructor<T, A extends readonly unknown[] = never[]> = new (
  ...args: A
) => T;

/**
 * What identifies a service: a class, or a `Token` for one that has no class
 * of its own. Both carry the service's type, so `get` returns it.
 */
export type Key<T = unknown> = Token<T> | AbstractConstructor<T>;

/** Whether `value` can be a key: a `Token` or a class. */
export function isKey(value: unknown): value is Key {
  return typeof value === 'function' || value instanceof Token;
}

/**
 * A readable name for a key, used in error messages. Safe on anything, so a
 * plain JavaScript caller passing `undefined` or a number still gets a
 * container error rather than a `TypeError` from building its message.
 */
export function describeKey(key: Key): string {
  const value: unknown = key;
  if (value instanceof Token) return value.toString();
  if (typeof value === 'function') {
    return value.name === '' ? '<anonymous class>' : value.name;
  }
  const shown =
    typeof value === 'symbol' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
      ? String(value)
      : typeof value === 'string'
        ? JSON.stringify(value)
        : value === null
          ? 'null'
          : typeof value;
  return `<invalid key: ${shown}>`;
}
