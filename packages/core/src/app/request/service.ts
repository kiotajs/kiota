import type { Key } from '../../di/index.js';

/**
 * A handler or interceptor to resolve from each request's scope, made by
 * `service(key)`. Only `service` makes one, so a route can tell it apart from
 * a function to call or an object to use.
 */
export class ServiceRef<T> {
  // A private field makes the class nominal: a plain `{ key }` isn't one.
  readonly #key: Key<T>;

  /** Use `service(key)`. */
  constructor(key: Key<T>) {
    this.#key = key;
  }

  /** The key the service is registered under. */
  get key(): Key<T> {
    return this.#key;
  }
}

/**
 * Route to a service instead of calling a function: the handler or
 * interceptor registered under `key` is resolved from each request's scope.
 * Keep it a `singleton` (the default) when it reads the request from the call, or
 * as `scoped` to take request-scoped services in its constructor. `start`
 * checks that every key named this way is registered.
 *
 * `app.get('/users/:id', service(UserHandler))`
 */
export function service<T>(key: Key<T>): ServiceRef<T> {
  return new ServiceRef(key);
}
