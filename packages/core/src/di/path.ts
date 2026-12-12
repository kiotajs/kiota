import type { Site } from './site.js';
import type { Key } from './token.js';
import type { Lifetime } from './types.js';

/** One service on the chain being resolved, with where it was registered. */
export interface Step {
  readonly key: Key;
  readonly site: Site | undefined;
  /** The registration's lifetime, for services a factory builds. */
  readonly lifetime?: Lifetime;
}

/**
 * The innermost singleton on `path`: what a scope's own values are out of
 * reach for, since singletons are built outside any scope.
 */
export function innermostSingleton(path: Path): Key | undefined {
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const step = path[i];
    if (step?.lifetime === 'singleton') return step.key;
  }
  return undefined;
}

/** The chain of services being resolved, outermost first. */
export type Path = readonly Step[];

export function keysOf(path: Path): Key[] {
  return path.map((step) => step.key);
}

export function isOnPath(path: Path, key: Key): boolean {
  return path.some((step) => step.key === key);
}

/** Where each key on `path` was registered, for error messages; the first step wins. */
export function sitesOf(path: Path): Map<Key, string> {
  const sites = new Map<Key, string>();
  for (const { key, site } of path) {
    const location = site?.location;
    if (location !== undefined && !sites.has(key)) sites.set(key, location);
  }
  return sites;
}
