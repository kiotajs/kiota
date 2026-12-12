import type { Resolver } from './types.js';
import type { Key } from './token.js';

/**
 * What a container and a scope share: resolving services, and disposal as
 * `AsyncDisposable`. Lookups go to `resolver`, which resolves from the
 * scope's store, or the container's. State lives in `#private` fields, so
 * none of it shows on the public objects (`Object.keys`, `JSON.stringify`)
 * or can be reached from plain JavaScript.
 */
export abstract class BaseResolver implements Resolver, AsyncDisposable {
  readonly #resolver: Resolver;

  protected constructor(resolver: Resolver) {
    this.#resolver = resolver;
  }

  get<T>(key: Key<T>): T {
    return this.#resolver.get(key);
  }

  getOptional<T>(key: Key<T>): T | undefined {
    return this.#resolver.getOptional(key);
  }

  getAll<T>(key: Key<T>): T[] {
    return this.#resolver.getAll(key);
  }

  has(key: Key): boolean {
    return this.#resolver.has(key);
  }

  abstract dispose(): Promise<void>;

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose();
  }
}
