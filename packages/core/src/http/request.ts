import { validate, type Schema } from './schema.js';

/** The HTTP methods an application can route. */
export type HttpMethod =
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

/** What a call reads of its request, in web-standard types, so code reads it the same way on any engine. */
export interface RequestView {
  /** The method, in capitals, such as `GET`. */
  readonly method: string;
  /** The path, without the query string, such as `/users/7`. */
  readonly path: string;
  /**
   * The route's path parameters, such as `{ id: '7' }` for `/users/:id`;
   * empty when no route matched.
   */
  readonly params: Readonly<Record<string, string>>;
  /** The query string, such as `page=2` in `/users?page=2`. */
  readonly query: URLSearchParams;
  /** The request headers; `get` ignores case. */
  readonly headers: Headers;
}

/** The parts of a request's URL. */
export interface RequestTarget {
  /** The path, as it came: escapes are not decoded. */
  readonly path: string;
  /** The query string without its `?`; empty for none. */
  readonly search: string;
}

/**
 * The path and query string of a request's URL, such as `/users?page=2`:
 * also of an absolute one, as a client of a proxy sends
 * (`GET http://host/users`).
 */
export function readTarget(url: string): RequestTarget {
  const hash = url.indexOf('#');
  const target = hash === -1 ? url : url.slice(0, hash);
  const mark = target.indexOf('?');
  const path = mark === -1 ? target : target.slice(0, mark);
  return {
    path: path.startsWith('/') ? path : withoutOrigin(path),
    search: mark === -1 ? '' : target.slice(mark + 1),
  };
}

function withoutOrigin(url: string): string {
  return url.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, '') || '/';
}

/**
 * `value` as a list: an array as it is, any other value in one of its own.
 * A query parameter given once arrives as a string, so put this before a
 * list's schema for one or more to pass:
 * `z.preprocess(toList, z.array(z.string()))`. `undefined` stays, for the
 * schema to say whether the parameter is required.
 */
export function toList(value: unknown): unknown {
  return value === undefined || Array.isArray(value) ? value : [value];
}

/**
 * The query string of `view`, checked against a route's `query` schema.
 * The schema gets an object with a string for each key given once, and an
 * array of strings for a key given more than once, so `?page=2&tag=a&tag=b` is
 * `{ page: '2', tag: ['a', 'b'] }`. A query the schema refuses rejects
 * with an `HttpError` 400 whose Problem Details list each issue under
 * `errors`.
 */
export function readQuery<T>(view: RequestView, schema: Schema<T>): Promise<T> {
  // In one pass: `getAll` for each key would search the whole query again,
  // and a client may send thousands of keys.
  const values = new Map<string, string | string[]>();
  for (const [key, value] of view.query) {
    const before = values.get(key);
    if (before === undefined) values.set(key, value);
    else if (typeof before === 'string') values.set(key, [before, value]);
    else before.push(value);
  }
  // fromEntries defines own properties, so a key such as `__proto__` is
  // data like any other, never the object's prototype.
  const query = Object.fromEntries(values);
  return validate(query, schema, 'The query string is invalid.');
}
