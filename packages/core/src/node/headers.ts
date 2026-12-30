import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';

/** `request`'s headers as a `Headers`: a repeated one has all its values. */
export function requestHeaders(request: IncomingMessage): Headers {
  if (IS_NODE) return new RequestHeaders(request.headers);
  const headers = new Headers();
  copy(request.headers, headers);
  return headers;
}

function copy(given: IncomingHttpHeaders, headers: Headers): void {
  for (const [name, value] of Object.entries(given)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      headers.append(name, item);
    }
  }
}

/**
 * A request's headers. `get` and `has` read them where `node:http` has them,
 * and anything else first copies them all into the `Headers` that this is.
 * Most requests need one or two, and copying all that a browser sends takes
 * as long as the rest of what kiota does for a small request.
 */
class RequestHeaders extends Headers {
  /** What `node:http` read, until it is copied. */
  #given: IncomingHttpHeaders | undefined;

  static {
    const { get, has } = Headers.prototype;
    // Reading a member, such as to call it, copies them, and gives `Headers`'
    // own: Node.js passes on a `Headers` faster when it has its iterator.
    for (const name of Reflect.ownKeys(Headers.prototype)) {
      const member = Reflect.getOwnPropertyDescriptor(Headers.prototype, name);
      const method: unknown = member?.value;
      if (typeof method !== 'function') continue;
      Object.defineProperty(this.prototype, name, {
        get(this: RequestHeaders) {
          this.#copy();
          return method;
        },
        configurable: true,
      });
    }
    // Not as methods of the class: Node's types have properties, which those
    // can't override. Without a value, `Headers` answers, or refuses the name.
    Object.defineProperties(this.prototype, {
      get: {
        value(this: RequestHeaders, name: string) {
          return this.#read(name) ?? get.call(this, name);
        },
      },
      has: {
        value(this: RequestHeaders, name: string) {
          return this.#read(name) !== undefined || has.call(this, name);
        },
      },
    });
  }

  constructor(given: IncomingHttpHeaders) {
    super();
    this.#given = given;
  }

  /** The value of `name`, when that takes no copy. Otherwise makes it, and leaves the answer to `Headers`. */
  #read(name: unknown): string | undefined {
    const given = this.#given;
    if (given === undefined) return undefined;
    const lower = String(name).toLowerCase();
    const value = given[lower];
    // A copy changes some: the space that `node:http` leaves at the end when a
    // repeated header is empty the last time, and what middleware may have set,
    // such as a number, or another value under the same name in capitals.
    const isText = value === undefined || typeof value === 'string';
    if (isText && value?.trim() === value && !hasInCapitals(given, lower)) {
      return value;
    }
    this.#copy();
    return undefined;
  }

  #copy(): void {
    const given = this.#given;
    if (given === undefined) return;
    this.#given = undefined;
    copy(given, this);
  }
}

/** Whether `given` has `name`, which is in lower case, in capitals too. */
function hasInCapitals(given: IncomingHttpHeaders, name: string): boolean {
  return Object.keys(given).some(
    (other) =>
      other.length === name.length &&
      other !== name &&
      other.toLowerCase() === name,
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
