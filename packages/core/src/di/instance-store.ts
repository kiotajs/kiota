import {
  DisposalErrors,
  disposeOwned,
  throwDisposalErrors,
  type Owned,
  type Ownership,
} from './disposal.js';
import type { DependencyStep } from './dependency-path.js';
import { DisposedError } from './errors.js';
import { isObject, isPromiseLike } from './guards.js';
import type { Observers } from './observers.js';
import type { FactoryProvider, Registration } from './registration.js';
import type { Key } from './token.js';

/** What every store of one container shares. */
export interface StoreContext {
  readonly ownership: Ownership;
  readonly observers: Observers;
}

/**
 * The state of one lifetime boundary, the root container or one scope: the
 * instances it cached, the ones it must dispose, and, for a scope, its own
 * registrations. A root store also tracks its open scopes, so disposing the
 * container disposes them first.
 *
 * Every request opens a scope, and few use all of this, so the collections
 * most of them leave empty are made when first needed.
 */
export class InstanceStore {
  /** Values only this scope sees. Unused in the root. */
  readonly registrations = new Map<Key, Registration>();
  /** Cached singleton or scoped instances (a promise, for an async one). */
  readonly instances = new Map<FactoryProvider, unknown>();
  /** Providers whose factory is running, to catch re-entrant creation. */
  building: Set<FactoryProvider> | undefined;
  /** The step each async instance that hasn't settled is built in, to catch cycles of them. */
  settling: Map<FactoryProvider, DependencyStep> | undefined;
  /** Instances to dispose, in creation order. */
  readonly #owned: Owned[] = [];
  /** Async instances that have not settled yet. */
  #pending: Set<Promise<void>> | undefined;
  /** Open scopes, oldest first, disposed before this store's own instances. Unused in a scope. */
  #scopes: Set<InstanceStore> | undefined;
  #disposal: Promise<void> | undefined;

  constructor(
    readonly label: string,
    private readonly context: StoreContext,
    private readonly parent?: InstanceStore,
  ) {
    if (parent) (parent.#scopes ??= new Set()).add(this);
  }

  assertOpen(): void {
    if (this.#disposal !== undefined) {
      throw new DisposedError(`The ${this.label} has been disposed.`);
    }
  }

  /** Caches an instance, and owns it for disposal once it is known. */
  cache(provider: FactoryProvider, instance: unknown): void {
    this.instances.set(provider, instance);
    if (!isPromiseLike(instance)) {
      this.#adopt(instance, provider);
      return;
    }
    const settled = Promise.resolve(instance).then(
      (value: unknown) => {
        this.#adopt(value, provider);
      },
      () => {
        // Do not keep a failed async instance: the next resolution retries.
        if (this.instances.get(provider) === instance) {
          this.instances.delete(provider);
        }
      },
    );
    const pending = (this.#pending ??= new Set());
    pending.add(settled);
    void settled.then(() => {
      pending.delete(settled);
    });
  }

  /**
   * Takes ownership of `instance` if nothing owns it yet. An object is
   * disposed once, by the store that first created it, and never when it
   * was registered as a value, even if a factory returns it.
   */
  #adopt(instance: unknown, provider: FactoryProvider): void {
    if (!this.context.ownership.claim(instance, provider.dispose)) return;
    if (isObject(instance) && this.#isOwnValue(instance)) return;
    this.#owned.push({ instance, provider });
  }

  /** Whether `instance` was registered with this scope as a value. */
  #isOwnValue(instance: object): boolean {
    for (const registration of this.registrations.values()) {
      if (registration.kind === 'value' && registration.value === instance) {
        return true;
      }
    }
    return false;
  }

  /**
   * Disposes open scopes, then this store's instances. Safe to call more
   * than once. A dispose hook must not wait for its own scope's disposal, or
   * for the container's once that has started: each waits for the other.
   */
  dispose(): Promise<void> {
    this.#disposal ??= this.#disposeAll();
    return this.#disposal;
  }

  async #disposeAll(): Promise<void> {
    const errors: unknown[] = [];
    try {
      errors.push(...(await this.#disposeScopes()));
      // Let async instances settle so that what they resolve to is disposed too.
      if (this.#pending) await Promise.all(this.#pending);
      this.instances.clear();
      errors.push(
        ...(await disposeOwned(
          this.#owned.splice(0).reverse(),
          this.context.observers,
        )),
      );
    } finally {
      if (this.parent) this.parent.#scopes?.delete(this);
    }
    throwDisposalErrors(errors, this.label);
  }

  /** Scopes first, newest first: their services may use the singletons. */
  async #disposeScopes(): Promise<unknown[]> {
    const errors: unknown[] = [];
    for (const scope of [...(this.#scopes ?? [])].reverse()) {
      if (scope.#disposal !== undefined) {
        // Already disposing: wait for it, but its caller gets its errors.
        await scope.#disposal.catch(() => undefined);
        continue;
      }
      try {
        await scope.dispose();
      } catch (error) {
        errors.push(
          ...(error instanceof DisposalErrors
            ? (error.errors as unknown[])
            : [error]),
        );
      }
    }
    return errors;
  }
}
