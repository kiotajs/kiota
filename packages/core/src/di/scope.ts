import { BaseResolver } from './base-resolver.js';
import { TrackingResolver } from './tracking-resolver.js';
import type { InstanceStore } from './instance-store.js';
import type { Resolution } from './resolution.js';
import type { Key } from './token.js';

/** A unit of work, such as a request, with its own scoped instances. */
export class Scope extends BaseResolver {
  readonly #resolution: Resolution;
  readonly #store: InstanceStore;

  /** @internal Use `Container.createScope`. */
  constructor(resolution: Resolution) {
    const store = resolution.openScope();
    super(new TrackingResolver(resolution, store, []));
    this.#resolution = resolution;
    this.#store = store;
  }

  /**
   * Register a value only this scope sees, such as the current request.
   * Scoped and transient services resolved from this scope can depend on it;
   * singletons cannot, since the container builds them. It shadows the
   * container's registration for the same key; a key the container
   * registered as `multi` can't be shadowed. Register before resolving
   * anything that needs it: instances already cached in the scope keep what
   * they saw.
   */
  value<T>(key: Key<T>, value: NoInfer<T>): this {
    this.#resolution.registry.registerScopeValue(key, value, this.#store);
    return this;
  }

  /**
   * Dispose every scoped instance this scope created, newest first. Safe to
   * call more than once.
   */
  dispose(): Promise<void> {
    return this.#store.dispose();
  }
}
