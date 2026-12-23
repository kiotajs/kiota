import type { Resolution } from './resolution.js';
import {
  CircularDependencyError,
  NotRegisteredError,
  RegistrationError,
  ServiceNotCreatedError,
} from './errors.js';
import { isPromiseLike } from './guards.js';
import type { FactoryProvider } from './registration.js';
import type { InstanceStore } from './instance-store.js';
import { Token, describeKey, type Key } from './token.js';
import type { BuildOptions, BuildFailure } from './types.js';

/**
 * Builds every singleton registered in the container and follows every
 * alias, collecting each failure instead of stopping at the first. Async
 * singletons are started in registration order and awaited together, so
 * startup takes as long as the slowest chain of them, and failures are
 * reported in registration order whichever fails first. A service that
 * several registrations need, and that fails, is reported once, under the
 * first of them. An alias may end at a key in `options.scopeValues`, which
 * scopes provide. With `options.scoped`, then builds every scoped service in
 * a throwaway scope (see `checkScoped`). Stops with `DisposedError` if the
 * container is disposed meanwhile.
 */
export async function buildContainer(
  resolution: Resolution,
  options: BuildOptions,
): Promise<BuildFailure[]> {
  const { registry, root } = resolution;
  root.assertOpen();
  const scopeValues = new Set<Key>(options.scopeValues);
  const checks: { readonly key: Key; readonly done: Promise<unknown> }[] = [];
  const check = (key: Key, run: () => unknown): void => {
    // The executor runs now, and what it throws rejects.
    const done = new Promise((resolve) => {
      resolve(run());
    });
    checks.push({ key, done });
  };
  const fail = (key: Key, error: unknown): void => {
    check(key, () => {
      throw error;
    });
  };
  for (const [key, registration] of registry.entries()) {
    if (registration.kind === 'alias') {
      check(key, () => {
        registry.assertAliasResolves(key, scopeValues);
      });
      continue;
    }
    // Each provider on its own, so one broken plugin doesn't hide the next.
    const providers =
      registration.kind === 'multi' ? registration.providers : [registration];
    for (const provider of providers) {
      if (provider.kind !== 'factory') continue;
      if (provider.lifetime === 'singleton') {
        check(key, () => resolution.provide(provider, key, undefined, []));
      } else if (provider.lifetime === 'transient' || options.scoped !== true) {
        // Not built here (scoped ones only with `scoped`): check the keys a
        // `class(X, [deps])` registration names, without building.
        checkDeps(resolution, provider, key, scopeValues, fail);
      }
    }
  }
  const results = await Promise.allSettled(checks.map(({ done }) => done));
  // Disposed meanwhile: say so, rather than report what that broke.
  root.assertOpen();
  const failures: BuildFailure[] = [];
  const reported = new ReportedFailures(resolution);
  const report = (key: Key, error: unknown): void => {
    if (reported.isNew(error)) failures.push({ key, error });
  };
  results.forEach((result, i) => {
    const key = checks[i]?.key;
    if (result.status === 'rejected' && key !== undefined) {
      report(key, result.reason);
    }
  });
  if (options.scoped === true) {
    await checkScoped(resolution, scopeValues, report);
  }
  return failures;
}

/** Stands for the scope `checkScoped` opens, in a report that disposing it failed. */
const THROWAWAY = new Token<never>('the throwaway scope');

/**
 * Builds every scoped service once in a throwaway scope, where each key in
 * `scopeValues` is a stand-in that throws when used. A service whose build
 * fails because it used a stand-in is skipped: only a real scope can tell.
 * A key in `scopeValues` that can't take a scope value is reported. The
 * scope is disposed afterwards, and a disposal failure is reported too.
 */
async function checkScoped(
  resolution: Resolution,
  scopeValues: ReadonlySet<Key>,
  report: (key: Key, error: unknown) => void,
): Promise<void> {
  const { registry, root } = resolution;
  root.assertOpen();
  const store: InstanceStore = resolution.openScope();
  const reportReal = (key: Key, error: unknown): void => {
    for (const real of realErrors(error)) report(key, real);
  };
  try {
    for (const key of scopeValues) {
      try {
        registry.registerScopeValue(key, standIn(key), store);
      } catch (error) {
        // Such as a multi key, which no scope can give a value either.
        report(key, error);
      }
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
          reportReal(key, error);
        }
      }
    }
  } finally {
    try {
      await store.dispose();
    } catch (error) {
      reportReal(THROWAWAY, error);
    }
  }
}

/**
 * Report each key `provider` names as a dependency that nothing provides:
 * no registration (following aliases) and not one of `scopeValues`.
 */
function checkDeps(
  resolution: Resolution,
  provider: FactoryProvider,
  key: Key,
  scopeValues: ReadonlySet<Key>,
  report: (key: Key, error: unknown) => void,
): void {
  const { registry } = resolution;
  for (const dep of provider.deps ?? []) {
    if (scopeValues.has(dep)) continue;
    const found = registry.lookup(dep, undefined);
    if (found?.kind === 'multi') {
      report(
        key,
        new RegistrationError(
          `${describeKey(dep)} has multi registrations, so ${describeKey(key)} can't take it as one dependency: register it with factory and getAll.`,
          { sites: registry.sitesOf([key], undefined) },
        ),
      );
      continue;
    }
    if (found === undefined) {
      report(
        key,
        new NotRegisteredError(dep, [key], registry.sitesOf([key], undefined)),
      );
      continue;
    }
    try {
      registry.assertAliasResolves(dep, scopeValues);
    } catch (error) {
      report(key, error);
    }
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
      `${describeKey(key)} is a stand-in while the container is built; a real scope provides it.`,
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

/**
 * The failures in `error` that didn't come from a stand-in: none for a
 * `StandInError` or an error caused by one, each such member of an
 * `AggregateError` (several disposals failing together), else `error`.
 */
function realErrors(error: unknown, seen = new Set<unknown>()): unknown[] {
  if (error instanceof StandInError) return [];
  if (!(error instanceof Error) || seen.has(error)) return [error];
  seen.add(error);
  if (error instanceof AggregateError && error.errors.length > 0) {
    return (error.errors as unknown[]).flatMap((e) => realErrors(e, seen));
  }
  if (error.cause !== undefined && realErrors(error.cause, seen).length === 0) {
    return [];
  }
  return [error];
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
