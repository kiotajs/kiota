import type { Key, Token } from './token.js';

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

/**
 * The keys for a constructor's parameters `A`, in order, as `class` takes
 * them: a token or class for each, typed by the parameter.
 */
export type DependencyKeys<A extends readonly unknown[]> = {
  readonly [I in keyof A]: Key<A[I]>;
};

/**
 * The services the keys `K` name, in order, as the function given with them
 * to `factory` or `inject` takes them.
 */
export type Injected<K extends readonly Key[]> = {
  -readonly [I in keyof K]: K[I] extends Token<infer T>
    ? T
    : K[I] extends abstract new (...args: never[]) => infer T
      ? T
      : unknown;
};

/** Builds a service. Resolve dependencies through `resolver`, never through a captured container. */
export type Factory<T> = (resolver: Resolver) => T;

/** Options for `alias`; `value`, `factory` and `class` take them too. */
export interface OverrideOptions {
  /**
   * Replace what the key already has (a single registration, or a whole
   * multi list), instead of throwing because it is taken: how a test puts
   * a double in place of a service a module registered. Allowed only until
   * the container resolves its first service, so that every service sees
   * the replacement. With nothing to replace, it registers as usual.
   */
  readonly override?: boolean;
}

/** Options for `value`; `factory` and `class` take them too. */
export interface ValueOptions extends OverrideOptions {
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

/** Options for `container.build`. */
export interface BuildOptions {
  /**
   * Keys that every scope provides with `scope.value`, such as the current
   * request. A scoped or transient service may name one as a dependency, and
   * an alias may point at one, without a registration for it.
   */
  readonly scopeKeys?: Iterable<Key>;
}

/** One registration that `build` could not build or follow. */
export interface BuildFailure {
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
      readonly duration: number;
      /** Set when it failed: what the factory or disposal threw. */
      readonly error?: unknown;
    };

/** Receives the events `container.observe` reports. */
export type ContainerObserver = (event: ContainerEvent) => void;
