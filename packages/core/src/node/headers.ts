import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { HEADER_NAME } from '../http/headers.js';

/** `request`'s headers as a `Headers`: a repeated one has all its values. */
export function requestHeaders(request: IncomingMessage): Headers {
  const given = request.headers;
  if (IS_NODE) {
    const names = Object.keys(given);
    const values = textOf(names, given);
    if (values !== undefined) return new RequestHeaders(names, values);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(given)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      headers.append(name, item);
    }
  }
  return headers;
}

/**
 * The values of `names`, when all are text and every name is in lower case, as
 * `node:http` has them. It lists those of `set-cookie`, and middleware may have
 * set a number, or `X-User` beside the client's own `x-user`.
 */
function textOf(
  names: readonly string[],
  given: IncomingHttpHeaders,
): string[] | undefined {
  const values: string[] = [];
  for (const name of names) {
    const value = given[name];
    if (typeof value !== 'string' || name !== name.toLowerCase()) {
      return undefined;
    }
    values.push(value);
  }
  return values;
}

const { entries, get, has, set } = Headers.prototype;

/**
 * A request's headers, as they were when this was made. `get` and `has` answer
 * from those, and anything else first copies them all into the `Headers` that
 * this is. Most requests need one or two, and copying all that a browser sends
 * takes as long as the rest of what kiota does for a small request.
 */
class RequestHeaders extends Headers {
  /** What is yet to be copied. Two lists are quicker to make than a `Map`. */
  #given: { names: readonly string[]; values: readonly string[] } | undefined;

  static {
    for (const name of Reflect.ownKeys(Headers.prototype)) {
      const member = Reflect.getOwnPropertyDescriptor(Headers.prototype, name);
      const method: unknown = member?.value;
      if (typeof method !== 'function') continue;
      Object.defineProperty(this.prototype, name, {
        ...member,
        value(this: RequestHeaders, ...args: unknown[]): unknown {
          this.#copy();
          return Reflect.apply(method, this, args);
        },
      });
    }
    const copyFirst = this.prototype[Symbol.iterator];
    // Not as methods of the class: Node's types have properties, which those
    // can't override.
    Object.defineProperties(this.prototype, {
      // To pass for a `Headers`, such as where a test compares it with one.
      constructor: { value: Headers },
      get: {
        value(this: RequestHeaders, ...args: [string]) {
          return this.#read(args[0]) ?? get.apply(this, args);
        },
      },
      has: {
        value(this: RequestHeaders, ...args: [string]) {
          return this.#read(args[0]) !== undefined || has.apply(this, args);
        },
      },
      // Node.js passes on a `Headers` faster when this is its own `entries`,
      // which copies nothing, so asking for it does.
      [Symbol.iterator]: {
        get(this: object | undefined) {
          // Of the prototype, or of nothing, as Vitest asks before it spies.
          if (this === undefined || !(#given in this)) return copyFirst;
          this.#copy();
          return entries;
        },
        set(this: object, value: unknown) {
          Object.defineProperty(this, Symbol.iterator, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        },
      },
    });
  }

  constructor(names: readonly string[], values: readonly string[]) {
    super();
    this.#given = { names, values };
  }

  /**
   * The value of `name`, when a `Headers` would have it as it is. When there is
   * none, or they are copied, `Headers` has the answer. Otherwise copies them,
   * for it to trim the value, or to refuse that or the name.
   */
  #read(name: unknown): string | undefined {
    const given = this.#given;
    if (given === undefined) return undefined;
    if (typeof name === 'string') {
      const at = given.names.indexOf(name.toLowerCase());
      if (at === -1) return undefined;
      const value = given.values[at];
      if (value !== undefined && HEADER_NAME.test(name) && isKept(value)) {
        return value;
      }
    }
    this.#copy();
    return undefined;
  }

  /**
   * Throws if `Headers` refuses one, which middleware may have set, and does
   * so every time: they stay as given until all are copied.
   */
  #copy(): void {
    const given = this.#given;
    if (given === undefined) return;
    given.names.forEach((name, at) => {
      set.call(this, name, given.values[at] ?? '');
    });
    this.#given = undefined;
  }
}

/**
 * Whether a `Headers` has `value` as it is, rather than trim or refuse it. A
 * single pattern would take five times as long for a token or a long cookie.
 */
function isKept(value: string): boolean {
  return (
    value.trim() === value &&
    !value.includes('\0') &&
    !value.includes('\r') &&
    !value.includes('\n') &&
    !/[\u0100-\uffff]/.test(value)
  );
}

/**
 * Whether this is Node.js. There, passing on a `Headers`, such as to `fetch`,
 * asks it for what it has, as the standard says, which copies them. Others may
 * take what it holds itself, which is nothing yet, as Bun did before 1.5.
 */
const IS_NODE =
  (
    globalThis as { navigator?: { userAgent?: string } }
  ).navigator?.userAgent?.startsWith('Node.js') === true;
