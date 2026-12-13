import type { Resolution } from './resolution.js';
import {
  CircularDependencyError,
  NotRegisteredError,
  ServiceNotCreatedError,
} from './errors.js';
import { isPromiseLike } from './guards.js';
import type { FactoryProvider } from './registration.js';
import type { InstanceStore } from './instance-store.js';
import { describeKey, type Key } from './token.js';
import type { ValidateOptions, ValidationFailure } from './types.js';

/**
 * Builds every singleton registered in the container, waiting for async
 * ones, and follows every alias, collecting each failure instead of
 * stopping at the first. A service that several registrations need, and
 * that fails, is reported once, under the first of them. An alias may end
 * at a key in `options.scopeValues`, which scopes provide. With
 * `options.scoped`, then builds every scoped service in a throwaway scope
 * (see `checkScoped`). Stops with `DisposedError` if the container is
 * disposed meanwhile.
 */
export async function validateContainer(
  resolution: Resolution,
  options: ValidateOptions,
): Promise<ValidationFailure[]> {
  const { registry, root } = resolution;
  root.assertOpen();
  const scopeValues = new Set<Key>(options.scopeValues);
  const failures: ValidationFailure[] = [];
  const reported = new ReportedFailures(resolution);
  const report = (key: Key, error: unknown): void => {
    if (reported.isNew(error)) failures.push({ key, error });
  };
  for (const [key, registration] of registry.entries()) {
    if (registration.kind === 'alias') {
      root.assertOpen();
      try {
        registry.assertAliasResolves(key, scopeValues);
      } catch (error) {
        report(key, error);
      }
      continue;
    }
    // Each provider on its own, so one broken plugin doesn't hide the next.
    const providers =
      registration.kind === 'multi' ? registration.providers : [registration];
    for (const provider of providers) {
      if (provider.kind !== 'factory' || provider.lifetime !== 'singleton') {
        continue;
      }
      // Disposed meanwhile (while an async singleton was awaited): stop,
      // rather than report every remaining singleton as disposed.
      root.assertOpen();
      try {
        const instance = resolution.provide(provider, key, undefined, []);
        if (isPromiseLike(instance)) await instance;
      } catch (error) {
        root.assertOpen();
        report(key, error);
      }
    }
  }
  if (options.scoped === true) {
    await checkScoped(resolution, scopeValues, report);
  }
  return failures;
}

/**
 * Builds every scoped service once in a throwaway scope, where each key in
 * `scopeValues` is a stand-in that throws when used. A service whose build
 * fails because it used a stand-in is skipped: only a real scope can tell.
 * The scope is disposed afterwards, and a disposal failure is reported too.
 */
async function checkScoped(
  resolution: Resolution,
  scopeValues: ReadonlySet<Key>,
  report: (key: Key, error: unknown) => void,
): Promise<void> {
  const { registry, root } = resolution;
  root.assertOpen();
  const store: InstanceStore = resolution.openScope();
  for (const key of scopeValues) {
    registry.registerScopeValue(key, standIn(key), store);
  }
  for (const [key, registration] of registry.entries()) {
    if (registration.kind === 'alias') continue;
    const providers =
      registration.kind === 'multi' ? registration.providers : [registration];
    for (const provider of providers) {
      if (provider.kind !== 'factory' || provider.lifetime !== 'scoped') {
        continue;
      }
      root.assertOpen();
      try {
        const instance = resolution.provide(provider, key, store, []);
        if (isPromiseLike(instance)) await instance;
      } catch (error) {
        root.assertOpen();
        if (!usedStandIn(error)) report(key, error);
      }
    }
  }
  try {
    await store.dispose();
  } catch (error) {
    if (!usedStandIn(error)) report('the throwaway scope', error);
  }
}

/** Thrown by a stand-in scope value when anything uses it. */
class StandInError extends Error {
  override name = 'StandInError';
}

/**
 * A stand-in for a scope value: reading or writing a named property throws
 * `StandInError`. Symbol properties read as missing, and it isn't a
 * thenable, so it can be stored, returned, awaited and checked for
 * disposal like any object without failing.
 */
function standIn(key: Key): unknown {
  const fail = (): never => {
    throw new StandInError(
      `${describeKey(key)} is a stand-in while the container is validated; a real scope provides it.`,
    );
  };
  return new Proxy(Object.create(null) as object, {
    get: (_target, property) =>
      typeof property === 'symbol' || property === 'then' ? undefined : fail(),
    set: fail,
    has: (_target, property) => (typeof property === 'symbol' ? false : fail()),
    ownKeys: fail,
    getOwnPropertyDescriptor: fail,
    defineProperty: fail,
    deleteProperty: fail,
    getPrototypeOf: fail,
    setPrototypeOf: fail,
  });
}

/** Whether `error`, or any error it holds, came from a stand-in. */
function usedStandIn(error: unknown, seen = new Set<unknown>()): boolean {
  if (error instanceof StandInError) return true;
  if (!(error instanceof Error) || seen.has(error)) return false;
  seen.add(error);
  if (
    error instanceof AggregateError &&
    (error.errors as unknown[]).some((e) => usedStandIn(e, seen))
  ) {
    return true;
  }
  return usedStandIn(error.cause, seen);
}

/**
 * The failures already reported, by what broke rather than by error object:
 * registrations that need the same broken service each fail with their own
 * error, and a cycle fails from every key on or leading to it. Keys are
 * compared by identity, never by description.
 */
class ReportedFailures {
  readonly #providers = new Set<FactoryProvider>();
  readonly #missing = new Set<Key>();
  readonly #cycles: Set<Key>[] = [];
  readonly #errors = new Set<unknown>();

  constructor(private readonly resolution: Resolution) {}

  /** Whether `error` is a failure not reported yet; remembers it. */
  isNew(error: unknown): boolean {
    if (error instanceof ServiceNotCreatedError) {
      const provider = this.resolution.failedProviders.get(error);
      if (provider !== undefined) return addNew(this.#providers, provider);
    }
    if (error instanceof NotRegisteredError) {
      return addNew(this.#missing, error.key);
    }
    if (error instanceof CircularDependencyError) {
      // Only the loop itself: the path also holds the keys leading into it.
      const last = error.path.at(-1);
      const cycle = new Set(error.path.slice(error.path.indexOf(last as Key)));
      const known = this.#cycles.some(
        (c) => c.size === cycle.size && [...cycle].every((k) => c.has(k)),
      );
      if (!known) this.#cycles.push(cycle);
      return !known;
    }
    return addNew(this.#errors, error);
  }
}

function addNew<T>(set: Set<T>, value: T): boolean {
  if (set.has(value)) return false;
  set.add(value);
  return true;
}
