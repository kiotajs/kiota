import {
  CircularDependencyError,
  NotRegisteredError,
  ServiceNotCreatedError,
} from './errors.js';
import { checkGraph } from './graph.js';
import { isPromiseLike } from './guards.js';
import type { FactoryProvider } from './registration.js';
import type { Resolution } from './resolution.js';
import type { Key } from './token.js';
import type { BuildOptions, BuildFailure } from './types.js';

/**
 * Checks what the container's registrations name (see `checkGraph`), and
 * stops there when something is wrong, before anything is built. Then builds
 * every singleton, waiting for async ones. Collects each failure instead of
 * stopping at the first; a service that several registrations need, and
 * that fails, is reported once, under the first of them. A dependency or an
 * alias may name a key in `options.scopeKeys`, which scopes provide. Stops
 * with `DisposedError` if the container is disposed meanwhile.
 *
 * One at a time on purpose. Started together, an async singleton would
 * count as created after the services that use it, so it would be
 * disposed first.
 */
export async function buildContainer(
  resolution: Resolution,
  options: BuildOptions,
): Promise<BuildFailure[]> {
  const { registry, root } = resolution;
  root.assertOpen();
  const failures: BuildFailure[] = [];
  const reported = new ReportedFailures(resolution);
  const report = (key: Key, error: unknown): void => {
    if (reported.isNew(error)) failures.push({ key, error });
  };
  registry.scopeKeys = new Set(options.scopeKeys);
  checkGraph(registry, registry.scopeKeys, report);
  if (failures.length > 0) return failures;
  registry.markResolved();
  for (const [key, registration] of registry.entries()) {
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
  return failures;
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
