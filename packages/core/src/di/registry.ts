import type { Ownership } from './disposal.js';
import {
  CircularDependencyError,
  NotRegisteredError,
  RegistrationError,
} from './errors.js';
import type { InstanceStore } from './instance-store.js';
import { checkKey } from './options.js';
import type { Registration, SingleRegistration } from './registration.js';
import { Site } from './site.js';
import { describeKey, type Key } from './token.js';

/**
 * What every key maps to: the container's registrations, and each scope's
 * own values (kept in its store). A key is registered once, unless a
 * registration overrides it.
 */
export class Registry {
  /** The container's own registrations, in registration order. */
  readonly #registrations = new Map<Key, Registration>();
  /** Whether a service was resolved: overriding is refused from then on. */
  #resolved = false;

  constructor(
    private readonly ownership: Ownership,
    private readonly root: InstanceStore,
  ) {}

  /** Note that the container resolved a service, so registrations can no longer be overridden. */
  markResolved(): void {
    this.#resolved = true;
  }

  /** The container's own registrations, in registration order. */
  entries(): [Key, Registration][] {
    return [...this.#registrations];
  }

  /**
   * Registers in the container. A `multi` registration adds to the key's
   * list; a key is either a list or a single registration, never both. One
   * that overrides replaces whatever the key has.
   */
  register(
    key: Key,
    registration: SingleRegistration,
    multi: boolean,
    override = false,
  ): void {
    this.root.assertOpen();
    checkKey(key);
    if (registration.kind === 'alias')
      checkKey(registration.target, 'alias target');
    const isMulti = multi && registration.kind !== 'alias';
    if (override && this.#registrations.has(key)) {
      if (this.#resolved) {
        throw new RegistrationError(
          `${describeKey(key)} can't be overridden: the container has resolved services already, which may hold the registration it would replace. Override before anything is resolved (before the app starts).`,
          { sites: this.sitesOf([key], undefined) },
        );
      }
      this.#registrations.delete(key);
    }
    const existing = this.#registrations.get(key);
    if (existing !== undefined && (existing.kind === 'multi') !== isMulti) {
      throw new RegistrationError(
        `${describeKey(key)} mixes multi and single registrations.`,
        { sites: this.sitesOf([key], undefined) },
      );
    }
    if (!isMulti && existing !== undefined) {
      throw this.#conflict(key, undefined);
    }
    if (registration.kind === 'value') {
      this.ownership.reserve(registration.value);
    }
    if (!isMulti) {
      this.#registrations.set(key, registration);
    } else if (existing?.kind === 'multi') {
      existing.providers.push(registration);
    } else {
      this.#registrations.set(key, {
        kind: 'multi',
        providers: [registration],
      });
    }
  }

  /**
   * Registers a value only `scope` sees, shadowing the container's
   * registration for `key`. A container's multi list can't be shadowed.
   */
  registerScopeValue(key: Key, value: unknown, scope: InstanceStore): void {
    this.root.assertOpen();
    scope.assertOpen();
    checkKey(key);
    if (this.#registrations.get(key)?.kind === 'multi') {
      throw new RegistrationError(
        `${describeKey(key)} has multi registrations, which a scope value cannot shadow.`,
        { sites: this.sitesOf([key], undefined) },
      );
    }
    if (scope.registrations.has(key)) throw this.#conflict(key, scope);
    this.ownership.reserve(value);
    scope.registrations.set(key, {
      kind: 'value',
      value,
      site: new Site(),
    });
  }

  /** The error for a second registration of `key`. */
  #conflict(key: Key, scope: InstanceStore | undefined): RegistrationError {
    const hint =
      scope === undefined
        ? ' To replace it, such as with a test double, pass { override: true }.'
        : '';
    return new RegistrationError(
      `${describeKey(key)} is already registered.${hint}`,
      { sites: this.sitesOf([key], scope) },
    );
  }

  /**
   * Where each of `keys` was registered, as seen from `scope`, for error
   * messages. A multi list gives its first entry's site; keys without a
   * known site are left out.
   */
  sitesOf(
    keys: Iterable<Key>,
    scope: InstanceStore | undefined,
  ): Map<Key, string> {
    const sites = new Map<Key, string>();
    for (const key of keys) {
      const registration = this.lookup(key, scope);
      const site =
        registration?.kind === 'multi'
          ? registration.providers[0]?.site
          : registration?.site;
      const location = site?.location;
      if (location !== undefined) sites.set(key, location);
    }
    return sites;
  }

  /** The registration for `key`: the scope's own, else the container's. */
  lookup(key: Key, scope: InstanceStore | undefined): Registration | undefined {
    return scope?.registrations.get(key) ?? this.#registrations.get(key);
  }

  /**
   * Where the alias chain from `key` ends: the first registration that is
   * not an alias, or `undefined` if it ends at nothing or loops.
   */
  followAliases(
    key: Key,
    scope: InstanceStore | undefined,
  ): { registration: Registration | undefined; loops: boolean } {
    const seen = new Set<Key>([key]);
    let registration = this.lookup(key, scope);
    while (registration?.kind === 'alias') {
      if (seen.has(registration.target)) return { registration, loops: true };
      seen.add(registration.target);
      registration = this.lookup(registration.target, scope);
    }
    return { registration, loops: false };
  }

  /**
   * Throws unless the container's alias chain from `key` ends at a
   * registration, or at one of `scopeValues`, keys that scopes provide.
   */
  assertAliasResolves(key: Key, scopeValues: ReadonlySet<Key>): void {
    const path: Key[] = [key];
    let registration = this.#registrations.get(key);
    while (registration?.kind === 'alias') {
      const target = registration.target;
      if (path.includes(target)) {
        throw new CircularDependencyError(
          [...path, target],
          this.sitesOf(path, undefined),
        );
      }
      registration = this.#registrations.get(target);
      if (registration === undefined && scopeValues.has(target)) return;
      if (registration === undefined) {
        throw new NotRegisteredError(
          target,
          path,
          this.sitesOf(path, undefined),
        );
      }
      path.push(target);
    }
  }
}
