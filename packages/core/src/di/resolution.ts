import { Ownership } from './disposal.js';
import {
  CircularDependencyError,
  ContainerError,
  NotRegisteredError,
  RegistrationError,
  ScopeError,
  ServiceNotCreatedError,
} from './errors.js';
import { TrackingResolver } from './tracking-resolver.js';
import { isPromiseLike } from './guards.js';
import { InstanceStore } from './instance-store.js';
import { Observers } from './observers.js';
import {
  innermostSingleton,
  isOnPath,
  keysOf,
  sitesOf,
  waitsFor,
  type DependencyPath,
  type DependencyStep,
} from './dependency-path.js';
import type { FactoryProvider, Provider } from './registration.js';
import { Registry } from './registry.js';
import { describeKey, type Key } from './token.js';

/**
 * Resolves services: the algorithm a container, its scopes and the
 * resolvers its factories receive all share. `scope` is the store of the
 * scope resolving, or `undefined` for the container; `path` is the chain of
 * keys being built, to report cycles and errors.
 */
export class Resolution {
  readonly ownership = new Ownership();
  readonly observers = new Observers();
  readonly root = new InstanceStore('container', this);
  readonly registry: Registry;
  /** The provider whose own factory raised each `ServiceNotCreatedError`. */
  readonly failedProviders = new WeakMap<object, FactoryProvider>();

  constructor() {
    this.registry = new Registry(this.ownership, this.root);
  }

  /** A new scope's store. */
  openScope(): InstanceStore {
    this.root.assertOpen();
    return new InstanceStore('scope', this, this.root);
  }

  has(key: Key, scope?: InstanceStore): boolean {
    this.#assertOpen(scope);
    const { registration, loops } = this.registry.followAliases(key, scope);
    return !loops && registration !== undefined;
  }

  resolve(
    key: Key,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown {
    this.#assertOpen(scope);
    this.registry.markResolved();
    if (isOnPath(path, key)) throw this.#cycle(path, key);

    const registration = this.registry.lookup(key, scope);
    if (registration === undefined) {
      throw new NotRegisteredError(
        key,
        keysOf(path),
        sitesOf(path),
        scope === undefined ? innermostSingleton(path) : undefined,
        scope !== undefined && this.registry.scopeKeys.has(key),
      );
    }
    if (registration.kind === 'multi') {
      throw new RegistrationError(
        `${describeKey(key)} has multi registrations. Use getAll.`,
      );
    }
    return registration.kind === 'alias'
      ? this.resolve(registration.target, scope, [
          ...path,
          { key, site: registration.site },
        ])
      : this.provide(registration, key, scope, path);
  }

  /**
   * Like `resolve`, but `undefined` when nothing is registered for `key`, or
   * an alias chain from it ends at nothing. An alias loop still throws.
   */
  resolveOptional(
    key: Key,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown {
    this.#assertOpen(scope);
    const { registration } = this.registry.followAliases(key, scope);
    return registration === undefined
      ? undefined
      : this.resolve(key, scope, path);
  }

  resolveAll(
    key: Key,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown[] {
    this.#assertOpen(scope);
    this.registry.markResolved();
    if (isOnPath(path, key)) throw this.#cycle(path, key);

    // Lists belong to the container: a scope's values never shadow them.
    const registration = this.registry.lookup(key, undefined);
    if (registration === undefined) return [];
    if (registration.kind === 'alias') {
      return this.resolveAll(registration.target, scope, [
        ...path,
        { key, site: registration.site },
      ]);
    }
    if (registration.kind !== 'multi') {
      throw new RegistrationError(
        `${describeKey(key)} is not a multi registration. Use get.`,
      );
    }
    return registration.providers.map((provider) =>
      this.provide(provider, key, scope, path),
    );
  }

  /** An instance from `provider`, registered under `key`: cached per its lifetime. */
  provide(
    provider: Provider,
    key: Key,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown {
    if (provider.kind === 'value') return provider.value;
    const built = this.#built(provider, scope);
    if (built !== undefined) return built;
    const next = [
      ...path,
      { key, site: provider.site, lifetime: provider.lifetime },
    ];
    switch (provider.lifetime) {
      case 'transient':
        return this.#build(provider, scope, next);
      case 'singleton':
        // Singletons only ever see the root, so they cannot capture a scoped
        // service or a scope's own registrations.
        return this.#getOrBuild(this.root, provider, undefined, next);
      case 'scoped':
        if (scope === undefined) {
          throw new ScopeError(
            key,
            keysOf(path),
            sitesOf(next),
            innermostSingleton(path),
          );
        }
        return this.#getOrBuild(scope, provider, scope, next);
    }
  }

  #assertOpen(scope: InstanceStore | undefined): void {
    this.root.assertOpen();
    scope?.assertOpen();
  }

  /**
   * The instance of `provider` that most lookups find: cached, and not
   * waited for by what is being built. `undefined` for any other.
   */
  #built(provider: FactoryProvider, scope: InstanceStore | undefined): unknown {
    const { lifetime } = provider;
    const store = lifetime === 'singleton' ? this.root : scope;
    if (lifetime === 'transient' || store?.settling?.has(provider)) {
      return undefined;
    }
    return store?.instances.get(provider);
  }

  /** The instance `store` cached for `provider`, built and cached on first use. */
  #getOrBuild(
    store: InstanceStore,
    provider: FactoryProvider,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown {
    const above = path.slice(0, -1);
    if (store.instances.has(provider)) {
      const settling = store.settling?.get(provider);
      if (settling !== undefined) this.#wait(above, settling);
      return store.instances.get(provider);
    }
    // Reached again while its own factory runs, outside the tracked path: for
    // example through a captured container or a lazy getter.
    if (store.building?.has(provider)) {
      throw this.#cycle(path, provider.key);
    }
    const building = (store.building ??= new Set());
    building.add(provider);
    let instance: unknown;
    try {
      instance = this.#build(provider, scope, path);
    } finally {
      building.delete(provider);
    }
    // The factory disposed the store while running.
    store.assertOpen();
    store.cache(provider, instance);
    const step = path.at(-1);
    if (step !== undefined && isPromiseLike(instance)) {
      const settling = (store.settling ??= new Map());
      settling.set(provider, step);
      const settled = (): void => {
        settling.delete(provider);
        step.waits = undefined;
      };
      void Promise.resolve(instance).then(settled, settled);
      this.#wait(above, step);
    }
    return instance;
  }

  /**
   * Note that the services being built along `path` wait for `target`, an
   * async one that hasn't settled. Throws when it waits for one of them:
   * each would wait for the other forever, on paths that never meet.
   */
  #wait(path: DependencyPath, target: DependencyStep): void {
    if (path.length === 0) return;
    const loop = waitsFor(target, path);
    if (loop !== undefined) {
      const whole = [...path, ...loop];
      throw new CircularDependencyError(keysOf(whole), sitesOf(whole));
    }
    for (const step of path) (step.waits ??= new Set()).add(target);
  }

  /** Runs `provider`'s factory, wrapping what it throws or rejects with. */
  #build(
    provider: FactoryProvider,
    scope: InstanceStore | undefined,
    path: DependencyPath,
  ): unknown {
    const resolver = new TrackingResolver(this, scope, path);
    let instance: unknown;
    try {
      instance = this.observers.watch('create', provider, () => {
        const built = provider.factory(resolver);
        // Follow a thenable once, here: some (lazy queries) run on each `then`.
        return isPromiseLike(built) ? Promise.resolve(built) : built;
      });
    } catch (error) {
      resolver.done();
      throw this.#creationError(provider, path, error);
    }
    // Lookups the factory defers (lazy getters) start a fresh resolution. An
    // async factory keeps its path until it settles, so async cycles still throw.
    if (!isPromiseLike(instance)) {
      resolver.done();
      return instance;
    }
    const done = (): void => {
      resolver.done();
    };
    const wrapped = Promise.resolve(instance).catch((error: unknown) => {
      throw this.#creationError(provider, path, error);
    });
    void wrapped.then(done, done);
    return wrapped;
  }

  /**
   * Why `provider`, the last service in `path`, could not be built. A
   * container error (a cycle, a scope mistake, a missing key, or a
   * dependency that failed, which already names its chain) passes through.
   */
  #creationError(
    provider: FactoryProvider,
    path: DependencyPath,
    error: unknown,
  ): unknown {
    if (error instanceof ContainerError) return error;
    const wrapped = new ServiceNotCreatedError(
      keysOf(path),
      error,
      sitesOf(path),
    );
    this.failedProviders.set(wrapped, provider);
    return wrapped;
  }

  /** `key` reached again along `path`: a cycle, naming where each key on it was registered. */
  #cycle(path: DependencyPath, key: Key): CircularDependencyError {
    return new CircularDependencyError([...keysOf(path), key], sitesOf(path));
  }
}
