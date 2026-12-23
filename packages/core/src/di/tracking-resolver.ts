import type { Resolution } from './resolution.js';
import type { InstanceStore } from './instance-store.js';
import type { DependencyPath } from './dependency-path.js';
import type { Key } from './token.js';
import type { Resolver } from './types.js';

/**
 * Resolves from one store (a scope's, or `undefined` for the container)
 * along `path`, the chain of keys being built, so cycles and errors name the
 * whole path. A factory receives one, which keeps its path until the factory
 * returns (or its promise settles); lookups it defers start afresh. A
 * container or scope resolves through one with an empty path.
 */
export class TrackingResolver implements Resolver {
  readonly #resolution: Resolution;
  readonly #scope: InstanceStore | undefined;
  #path: DependencyPath;

  constructor(
    resolution: Resolution,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ) {
    this.#resolution = resolution;
    this.#scope = scope;
    this.#path = path;
  }

  /** The factory has returned: later lookups are not part of its construction. */
  done(): void {
    this.#path = [];
  }

  get<T>(key: Key<T>): T {
    return this.#resolution.resolve(key, this.#scope, this.#path) as T;
  }

  getOptional<T>(key: Key<T>): T | undefined {
    return this.#resolution.resolveOptional(key, this.#scope, this.#path) as
      T | undefined;
  }

  getAll<T>(key: Key<T>): T[] {
    return this.#resolution.resolveAll(key, this.#scope, this.#path) as T[];
  }

  has(key: Key): boolean {
    return this.#resolution.has(key, this.#scope);
  }
}
