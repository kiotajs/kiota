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

/** A class usable as a key. Abstract classes and constructors with arguments are allowed. */
export type AbstractConstructor<T> = abstract new (...args: never[]) => T;

/** A class the container can instantiate: concrete, with a no-argument constructor. */
export type Constructor<T> = new () => T;

/**
 * Anything that identifies a service. Tokens and classes carry the service
 * type; strings and symbols do not, so `get` needs an explicit type argument.
 */
export type Key<T = unknown> =
  Token<T> | AbstractConstructor<T> | string | symbol;

/** Whether `value` can be a key: a string, a symbol, a `Token` or a class. */
export function isKey(value: unknown): value is Key {
  return (
    typeof value === 'string' ||
    typeof value === 'symbol' ||
    typeof value === 'function' ||
    value instanceof Token
  );
}

/**
 * A readable name for a key, used in error messages. Safe on anything, so a
 * plain JavaScript caller passing `undefined` or a number still gets a
 * container error rather than a `TypeError` from building its message.
 */
export function describeKey(key: Key): string {
  const value: unknown = key;
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'symbol') return value.toString();
  if (value instanceof Token) return value.toString();
  if (typeof value === 'function') {
    return value.name === '' ? '<anonymous class>' : value.name;
  }
  const shown =
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
      ? String(value)
      : value === null
        ? 'null'
        : typeof value;
  return `<invalid key: ${shown}>`;
}
