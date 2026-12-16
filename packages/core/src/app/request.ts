import { validate, type Schema } from './schema.js';
import { HttpError } from './http.js';

/**
 * What every engine can tell about a request, in web-standard types, so
 * code reads the request the same way on any engine. An engine builds one
 * in `EngineExchange.readRequest`.
 */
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

/**
 * The path parameter `name` of `view`, for `call.param`: a missing one
 * throws an `HttpError` 400.
 */
export function readParam(view: RequestView, name: string): string {
  const value = Object.hasOwn(view.params, name)
    ? view.params[name]
    : undefined;
  if (value === undefined) {
    throw new HttpError(400, `The path parameter "${name}" is missing.`);
  }
  return value;
}

/**
 * The query string of `view`, checked against `schema`, for
 * `call.readQuery` and a route's `query` schema. The schema gets an object
 * with a string for each key given once, and an array of strings for a
 * key given more than once, so `?page=2&tag=a&tag=b` is
 * `{ page: '2', tag: ['a', 'b'] }`. A query the schema refuses rejects
 * with an `HttpError` 400 whose Problem Details list each issue under
 * `errors`.
 */
export function readQuery<T>(view: RequestView, schema: Schema<T>): Promise<T> {
  // fromEntries defines own properties, so a key such as `__proto__` is
  // data like any other, never the object's prototype.
  const query = Object.fromEntries(
    [...new Set(view.query.keys())].map((key) => {
      const values = view.query.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }),
  );
  return validate(query, schema, 'The query string is invalid.', []);
}
