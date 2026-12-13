import type { Key } from './token.js';

/**
 * How long an instance made by a factory or class registration lives.
 *
 * - `singleton`: the default. One instance for the container, made on first
 *   use and shared by every scope. Disposed with the container.
 * - `transient`: a new instance on every resolution. Never cached or disposed.
 * - `scoped`: one instance per scope. Disposed with its scope. Cannot be
 *   resolved from the root container or from a singleton.
 */
export type Lifetime = 'singleton' | 'transient' | 'scoped';

/** Closes an instance when its container or scope is disposed. */
export type Disposer<T> = (instance: T) => unknown;

/** What factories receive to resolve their own dependencies. */
export interface Resolver {
  /** Resolve a service. Throws a `ContainerError` if it cannot. */
  get<T>(key: Key<T>): T;
  /** Resolve a service, or return `undefined` when nothing is registered for `key`. */
  getOptional<T>(key: Key<T>): T | undefined;
  /**
   * Resolve every `multi` registration for `key`, in registration order, or
   * an empty array when there are none.
   */
  getAll<T>(key: Key<T>): T[];
  /** Whether `key` is registered, following aliases to their target. */
  has(key: Key): boolean;
}

/** Builds a service. Resolve dependencies through `resolver`, never through a captured container. */
export type Factory<T> = (resolver: Resolver) => T;

/** Options for `value`; `factory` and `class` take them too. */
export interface ValueOptions {
  /**
   * Add to a list instead of claiming the key, so several modules can
   * contribute. Read the list with `getAll`.
   */
  readonly multi?: boolean;
}

/**
 * Options for `factory` and `class`. Only singletons and scoped services can
 * have a `dispose` hook: the container never keeps transients, so it could
 * not close them.
 */
export type RegistrationOptions<T = unknown> = ValueOptions &
  (
    | {
        readonly lifetime: 'transient';
        readonly dispose?: never;
      }
    | {
        /** Defaults to `singleton`. */
        readonly lifetime?: 'singleton' | 'scoped';
        /**
         * How to close the instance, for objects without `Symbol.dispose`,
         * such as `(pool) => pool.end()`. It replaces `[Symbol.asyncDispose]`
         * and `[Symbol.dispose]`. An async factory's hook gets the value the
         * promise resolved to, and is skipped if it rejected.
         */
        readonly dispose?: Disposer<Awaited<T>>;
      }
  );

/**
 * What a second registration for a key does:
 *
 * - `error`: throw `RegistrationError`. The default: two modules claiming
 *   one key is usually a mistake.
 * - `keep-first`: ignore the new registration. Handy in tests: register the
 *   test doubles first, then the app's modules, whose own registrations for
 *   those keys are skipped.
 */
export type ConflictPolicy = 'error' | 'keep-first';

/** Options for `new Container(options)`. */
export interface ContainerOptions {
  /**
   * What a second registration for the same key does. Applies to the
   * container and to each scope's values. Multi registrations add to their
   * list and never conflict. Defaults to `error`.
   */
  readonly onConflict?: ConflictPolicy;
}

/** Options for `container.validate`. */
export interface ValidateOptions {
  /**
   * Keys that every scope provides with `scope.value`, such as the current
   * request. An alias whose chain ends at one of them counts as resolving,
   * since it does in a scope that has the value.
   */
  readonly scopeValues?: Iterable<Key>;
  /**
   * Also build every scoped service once, in a throwaway scope that is
   * disposed afterwards, with a stand-in for each key in `scopeValues`.
   * A service that uses a stand-in while it is built (reads the request,
   * say) is skipped, since only a real scope can build it. Off by default.
   */
  readonly scoped?: boolean;
}

/** One registration that `validate` could not build or follow. */
export interface ValidationFailure {
  readonly key: Key;
  readonly error: unknown;
}

/**
 * What `observe` reports: a factory building a service (until its promise
 * settles, for an async one), or a disposal closing one, as it begins and
 * when it ends.
 */
export type ContainerEvent =
  | {
      readonly status: 'begin';
      readonly phase: 'create' | 'dispose';
      readonly key: Key;
      readonly lifetime: Lifetime;
    }
  | {
      readonly status: 'end';
      readonly phase: 'create' | 'dispose';
      readonly key: Key;
      readonly lifetime: Lifetime;
      /** How long it took, in milliseconds. */
      readonly ms: number;
      /** Set when it failed: what the factory or disposal threw. */
      readonly error?: unknown;
    };

/** Receives the events `container.observe` reports. */
export type ContainerObserver = (event: ContainerEvent) => void;
