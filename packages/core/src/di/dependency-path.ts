import type { Site } from './site.js';
import type { Key } from './token.js';
import type { Lifetime } from './types.js';

/** One service on the chain being resolved, with where it was registered. */
export interface DependencyStep {
  readonly key: Key;
  readonly site: Site | undefined;
  /** The registration's lifetime, for services a factory builds. */
  readonly lifetime?: Lifetime;
  /** The async services it waits for, directly or not, while it is being built. */
  waits?: Set<DependencyStep> | undefined;
}

/**
 * The steps from `from` to one of `path` along what each waits for, ends
 * included; `undefined` when `from` waits for none of them.
 */
export function waitsFor(
  from: DependencyStep,
  path: DependencyPath,
  seen = new Set<DependencyStep>(),
): DependencyStep[] | undefined {
  if (path.includes(from)) return [from];
  seen.add(from);
  for (const next of from.waits ?? []) {
    if (seen.has(next)) continue;
    const rest = waitsFor(next, path, seen);
    if (rest !== undefined) return [from, ...rest];
  }
  return undefined;
}

/**
 * The innermost singleton on `path`: what a scope's own values are out of
 * reach for, since singletons are built outside any scope.
 */
export function innermostSingleton(path: DependencyPath): Key | undefined {
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const step = path[i];
    if (step?.lifetime === 'singleton') return step.key;
  }
  return undefined;
}

/** The chain of services being resolved, outermost first. */
export type DependencyPath = readonly DependencyStep[];

export function keysOf(path: DependencyPath): Key[] {
  return path.map((step) => step.key);
}

export function isOnPath(path: DependencyPath, key: Key): boolean {
  return path.some((step) => step.key === key);
}

/** Where each key on `path` was registered, for error messages; the first step wins. */
export function sitesOf(path: DependencyPath): Map<Key, string> {
  const sites = new Map<Key, string>();
  for (const { key, site } of path) {
    const location = site?.location;
    if (location !== undefined && !sites.has(key)) sites.set(key, location);
  }
  return sites;
}
