import { describeKey, type Key } from './token.js';
import type { BuildFailure } from './types.js';

/** Where each key named in an error was registered, in the order named. */
export type RegistrationSites = ReadonlyMap<Key, string>;

/**
 * Base class for every error the container throws. When the keys it names
 * have known registration sites, the message ends with one line per key,
 * `  Key: registered at file:line:column`, and `sites` holds them.
 */
export class ContainerError extends Error {
  override name = 'ContainerError';
  readonly sites: RegistrationSites;

  constructor(
    message: string,
    options: { cause?: unknown; sites?: RegistrationSites | undefined } = {},
  ) {
    const { sites = new Map<Key, string>(), ...rest } = options;
    super(
      message +
        [...sites]
          .map(
            ([key, site]) => `\n  ${describeKey(key)}: registered at ${site}`,
          )
          .join(''),
      'cause' in rest ? { cause: rest.cause } : undefined,
    );
    this.sites = sites;
  }
}

/** A key was resolved that has no registration. */
export class NotRegisteredError extends ContainerError {
  override name = 'NotRegisteredError';

  constructor(
    readonly key: Key,
    path: readonly Key[] = [],
    sites?: RegistrationSites,
    /** The singleton that asked for `key`, when the resolution ran in one. */
    singleton?: Key,
    /** Whether `key` is one that scopes were to provide (`BuildOptions.scopeKeys`), and this one didn't. */
    scopeValue = false,
  ) {
    super(
      `No service is registered for ${describeKey(key)}` +
        (path.length > 0 ? ` (while resolving ${formatPath(path)}).` : '.') +
        (singleton === undefined
          ? ''
          : ` If ${describeKey(key)} is a value each scope provides (scope.value), ${describeKey(singleton)} can't see it, since it is a singleton: register ${describeKey(singleton)} as scoped.`) +
        (scopeValue
          ? ` It was declared as a value that scopes provide, but nothing gave it to this scope: call scope.value for it first, such as in an interceptor that runs before what needs it.`
          : ''),
      { sites },
    );
  }
}

/** A registration was invalid, for example a duplicate key or an alias to itself. */
export class RegistrationError extends ContainerError {
  override name = 'RegistrationError';
}

/** Services depend on each other in a loop, directly or through aliases. */
export class CircularDependencyError extends ContainerError {
  override name = 'CircularDependencyError';

  constructor(
    readonly path: readonly Key[],
    sites?: RegistrationSites,
  ) {
    super(`Circular dependency: ${formatPath(path)}.`, { sites });
  }
}

/**
 * A scoped service was resolved outside a scope: from the root container, or
 * from a singleton, which would hold on to one scope's instance forever.
 */
export class ScopeError extends ContainerError {
  override name = 'ScopeError';

  constructor(
    readonly key: Key,
    path: readonly Key[] = [],
    sites?: RegistrationSites,
    /** The singleton that needs it, when one does. */
    singleton?: Key,
  ) {
    const holder = singleton && describeKey(singleton);
    super(
      `${describeKey(key)} is scoped and cannot be resolved outside a scope` +
        (path.length > 0 ? ` (while resolving ${formatPath(path)})` : '') +
        (holder === undefined
          ? '. Resolve it from container.createScope().'
          : `. ${holder} is a singleton, so it can't depend on it: register ${holder} as scoped.`),
      { sites },
    );
  }
}

/**
 * A factory threw, or its promise rejected. The message names the chain of
 * services that led to it; the original error is the `cause`.
 */
export class ServiceNotCreatedError extends ContainerError {
  override name = 'ServiceNotCreatedError';
  readonly key: Key | undefined;

  constructor(path: readonly Key[], cause: unknown, sites?: RegistrationSites) {
    const key = path.at(-1);
    super(
      `Could not create ${key === undefined ? 'a service' : describeKey(key)}` +
        (path.length > 1 ? ` (while resolving ${formatPath(path)})` : '') +
        `: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause, sites },
    );
    this.key = key;
  }
}

/** The container or scope was used after it was disposed. */
export class DisposedError extends ContainerError {
  override name = 'DisposedError';
}

/**
 * `container.build()` found registrations it could not build or follow.
 * Each one is in `failures`, with the error it threw; the message lists them.
 */
export class ContainerBuildError extends ContainerError {
  override name = 'ContainerBuildError';

  constructor(readonly failures: readonly BuildFailure[]) {
    const count =
      failures.length === 1
        ? '1 registration'
        : `${String(failures.length)} registrations`;
    super(
      `${count} failed to build:` +
        failures
          .map(
            ({ key, error }) =>
              `\n  - ${describeKey(key)}: ${(error instanceof Error ? error.message : String(error)).replaceAll('\n', '\n    ')}`,
          )
          .join(''),
    );
  }
}

function formatPath(path: readonly Key[]): string {
  return path.map(describeKey).join(' -> ');
}
