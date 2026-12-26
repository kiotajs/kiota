import {
  isOnPath,
  innermostSingleton,
  keysOf,
  sitesOf,
  type DependencyPath,
} from './dependency-path.js';
import {
  CircularDependencyError,
  NotRegisteredError,
  RegistrationError,
  ScopeError,
} from './errors.js';
import type { Provider, Registration } from './registration.js';
import type { Registry } from './registry.js';
import { describeKey, type Key } from './token.js';

/**
 * Follows what every registration says it needs, an alias its target and a
 * `class` or `factory` its dependency keys, and reports what can't be
 * resolved: a loop, a key nothing provides, a list taken as one service, or
 * a scoped service under a singleton. It runs no factory, so a mistake is
 * found before a database is opened. What a factory that takes the resolver
 * asks for is unknown until it runs.
 *
 * Each failure has the error that resolving would throw, and the key of the
 * registration that led to it.
 */
export function checkGraph(
  registry: Registry,
  scopeKeys: ReadonlySet<Key>,
  report: (key: Key, error: unknown) => void,
): void {
  /**
   * The providers followed already, apart for those under a singleton, which
   * a scope's services and values are out of reach for.
   */
  const inScope = new Set<Provider>();
  const inSingleton = new Set<Provider>();

  /** Follow `key`, which the last registration on `path` names. */
  const resolve = (key: Key, path: DependencyPath, root: Key): void => {
    if (isOnPath(path, key)) {
      const loop = [...keysOf(path), key];
      report(root, new CircularDependencyError(loop, sitesOf(path)));
      return;
    }
    const singleton = innermostSingleton(path);
    if (singleton === undefined && scopeKeys.has(key)) return;
    const found = registry.lookup(key, undefined);
    if (found !== undefined) {
      follow(found, key, path, root);
      return;
    }
    report(
      root,
      new NotRegisteredError(key, keysOf(path), sitesOf(path), singleton),
    );
  };

  /** Follow what `registration`, which is `key`'s, names. */
  const follow = (
    registration: Registration,
    key: Key,
    path: DependencyPath,
    root: Key,
  ): void => {
    if (registration.kind === 'value') return;
    if (registration.kind === 'multi') {
      // An alias of a list is one: only a service can't take it as one.
      const taker = path.findLast((step) => step.lifetime !== undefined);
      if (taker !== undefined) report(root, takenAsOne(key, taker.key, path));
      return;
    }
    const { site } = registration;
    if (registration.kind === 'alias') {
      resolve(registration.target, [...path, { key, site }], root);
      return;
    }
    const { lifetime, deps = [] } = registration;
    const singleton = innermostSingleton(path);
    const outside = singleton !== undefined;
    const next = [...path, { key, site, lifetime }];
    if (lifetime === 'scoped' && outside) {
      report(root, new ScopeError(key, keysOf(path), sitesOf(next), singleton));
      return;
    }
    const followed =
      outside || lifetime === 'singleton' ? inSingleton : inScope;
    if (followed.has(registration)) return;
    followed.add(registration);
    for (const dep of deps) resolve(dep, next, root);
  };

  for (const [key, registration] of registry.entries()) {
    const each =
      registration.kind === 'multi' ? registration.providers : [registration];
    for (const one of each) follow(one, key, [], key);
  }
}

/** The error for `taker` naming `key`, a list, as one dependency. */
function takenAsOne(
  key: Key,
  taker: Key,
  path: DependencyPath,
): RegistrationError {
  return new RegistrationError(
    `${describeKey(key)} has multi registrations, so ${describeKey(taker)} can't take it as one service: read the list with getAll, in a factory that takes the resolver.`,
    { sites: sitesOf(path) },
  );
}

/**
 * The keys that resolving `key` in a scope with `provided` would ask for and
 * not find, following what registrations name as `checkGraph` does.
 */
export function unregistered(
  registry: Registry,
  key: Key,
  provided: ReadonlySet<Key>,
): ReadonlySet<Key> {
  const lacking = new Set<Key>();
  const seen = new Set<Key>();
  const follow = (next: Key): void => {
    if (seen.has(next) || provided.has(next)) return;
    seen.add(next);
    const found = registry.lookup(next, undefined);
    if (found === undefined) {
      lacking.add(next);
      return;
    }
    const each = found.kind === 'multi' ? found.providers : [found];
    for (const one of each) {
      if (one.kind === 'alias') follow(one.target);
      else if (one.kind === 'factory') one.deps?.forEach(follow);
    }
  };
  follow(key);
  return lacking;
}
