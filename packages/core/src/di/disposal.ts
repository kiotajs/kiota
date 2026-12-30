import { isObject } from './guards.js';
import type { Observers } from './observers.js';
import type { FactoryProvider } from './registration.js';
import type { Disposer } from './types.js';

type MaybeDisposable = Partial<Disposable & AsyncDisposable>;

/** An instance a container or scope must dispose, with the provider that built it. */
export interface Owned {
  readonly instance: unknown;
  readonly provider: FactoryProvider;
}

/** What every store of one container shares. */
export interface StoreContext {
  readonly ownership: Ownership;
  readonly observers: Observers;
}

/** The `AggregateError` disposal throws, told apart from one a hook threw. */
export class DisposalErrors extends AggregateError {}

/**
 * Which objects the container and its scopes own now, so each is disposed
 * once, by the store that first created it, and values the caller registered
 * never are. An object is free again once its disposal starts: a pool hands out
 * the same connection to one scope after another, and each must give it back.
 * A singleton never is: a scope whose factory returns one leaves it alone.
 * Shared by a container and all its scopes. A scope's own values aren't kept
 * here, but looked up by the scope when it matters: a weak set filled on every
 * request makes each garbage collection slower.
 */
export class Ownership {
  /** Registered values, which belong to the caller for good. */
  readonly #reserved = new WeakSet<object>();
  /** The singletons made so far, also those there is no way to dispose. */
  readonly #singletons = new WeakSet<object>();
  /** Instances a store has yet to dispose. */
  readonly #owned = new WeakSet<object>();

  /** A registered value: the caller owns it, so it is never disposed. */
  reserve(value: unknown): void {
    if (isObject(value)) this.#reserved.add(value);
  }

  /**
   * Takes ownership of `instance`, which `provider` built, if there is a
   * way to dispose it and nothing owns it yet. A primitive with a hook always
   * belongs to the caller: it can't be shared by identity.
   */
  claim(instance: unknown, { dispose, lifetime }: FactoryProvider): boolean {
    const singleton = lifetime === 'singleton';
    if (singleton && isObject(instance)) this.#singletons.add(instance);
    if (dispose === undefined && !isDisposable(instance)) return false;
    if (!isObject(instance)) return true;
    if (this.#reserved.has(instance) || this.#owned.has(instance)) return false;
    if (!singleton && this.#singletons.has(instance)) return false;
    this.#owned.add(instance);
    return true;
  }

  /** `instance` is about to be disposed: whoever creates it next owns it. */
  release(instance: unknown): void {
    if (isObject(instance)) this.#owned.delete(instance);
  }
}

/**
 * Disposes each instance in order, even when some fail, and returns the
 * failures.
 */
export async function disposeOwned(
  owned: readonly Owned[],
  { ownership, observers }: StoreContext,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const { instance, provider } of owned) {
    // Before its hook, which may hand it to another scope at once.
    ownership.release(instance);
    try {
      await observers.watch('dispose', provider, () =>
        disposeInstance(instance, provider.dispose),
      );
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

/** Throws what the disposal failures add up to, if any. */
export function throwDisposalErrors(errors: unknown[], label: string): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new DisposalErrors(
      errors,
      `${String(errors.length)} services failed to dispose with the ${label}.`,
    );
  }
}

function isDisposable(value: unknown): value is MaybeDisposable {
  if (!isObject(value)) return false;
  const candidate = value as MaybeDisposable;
  return (
    typeof candidate[Symbol.asyncDispose] === 'function' ||
    typeof candidate[Symbol.dispose] === 'function'
  );
}

/** Closes an instance with its hook, or else its own dispose method. */
async function disposeInstance(
  instance: unknown,
  dispose: Disposer<never> | undefined,
): Promise<void> {
  if (dispose !== undefined) {
    await (dispose as Disposer<unknown>)(instance);
    return;
  }
  const disposable = instance as MaybeDisposable;
  const asyncDispose = disposable[Symbol.asyncDispose];
  if (asyncDispose) await asyncDispose.call(disposable);
  else disposable[Symbol.dispose]?.call(disposable);
}
