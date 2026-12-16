import { BaseResolver } from './base-resolver.js';
import { RegistrationError, ValidationError } from './errors.js';
import { PathResolver } from './path-resolver.js';
import { checkFactoryOptions } from './options.js';
import { Resolution } from './resolution.js';
import { Scope } from './scope.js';
import { Site } from './site.js';
import { describeKey, isKey, type Constructor, type Key } from './token.js';
import type {
  ContainerObserver,
  DependencyKeys,
  Factory,
  OverrideOptions,
  RegistrationOptions,
  ValidateOptions,
  ValueOptions,
} from './types.js';
import { validateContainer } from './validation.js';

/**
 * A typed dependency injection container, with no dependencies of its own.
 *
 * Register services with `value`, `factory`, `class` and `alias`, then resolve
 * them with `get`. Use `createScope` for per-request (or per-job) instances.
 *
 * @example
 * const container = new Container()
 *   .value(Config, { url: 'postgres://...' })
 *   .factory(Db, (r) => new Db(r.get(Config)), {
 *     dispose: (db) => db.close(),
 *   })
 *   .class(RequestContext, { lifetime: 'scoped' })
 *   .alias('db', Db);
 *
 * const scope = container.createScope().value(Request, request);
 * scope.get(RequestContext);
 * await scope.dispose();
 */
export class Container extends BaseResolver {
  readonly #resolution: Resolution;

  constructor() {
    // Plain JavaScript, or code written for an older version, can pass it.
    // eslint-disable-next-line prefer-rest-params
    const given: unknown = arguments[0];
    if (given !== undefined) {
      throw new RegistrationError(
        'new Container() takes no options: to replace a registration, such as with a test double, register it again with { override: true }.',
      );
    }
    const resolution = new Resolution();
    super(new PathResolver(resolution, undefined, []));
    this.#resolution = resolution;
  }

  /** Register an existing value. It is returned as is and never disposed by the container. */
  value<T>(key: Key<T>, value: NoInfer<T>, options: ValueOptions = {}): this {
    this.#resolution.registry.register(
      key,
      { kind: 'value', value, site: new Site() },
      options.multi === true,
      options.override === true,
    );
    return this;
  }

  /** Register a factory that builds the service. */
  factory<T>(
    key: Key<T>,
    factory: Factory<T>,
    options: RegistrationOptions<NoInfer<T>> = {},
  ): this {
    if (typeof factory !== 'function') {
      throw new RegistrationError(
        `The factory for ${describeKey(key)} must be a function.`,
      );
    }
    return this.#factory(key, factory, options, undefined);
  }

  /** Register a class with a no-argument constructor under its own name. */
  class<T>(ctor: Constructor<T>, options?: RegistrationOptions<T>): this;
  /**
   * Register a class under its own name, built with the services `deps`
   * name, in the order of its constructor's parameters:
   * `class(SignupService, [Mailer, Clock])`.
   */
  class<T, A extends readonly unknown[]>(
    ctor: new (...args: A) => T,
    deps: NoInfer<DependencyKeys<A>>,
    options?: RegistrationOptions<T>,
  ): this;
  /** Register a class with a no-argument constructor under another key, such as a token or base class. */
  class<T>(
    key: Key<T>,
    ctor: Constructor<T>,
    options?: RegistrationOptions<T>,
  ): this;
  /** Register a class under another key, built with the services `deps` name. */
  class<T, A extends readonly unknown[]>(
    key: Key<T>,
    ctor: new (...args: A) => NoInfer<T>,
    deps: NoInfer<DependencyKeys<A>>,
    options?: RegistrationOptions<T>,
  ): this;
  class(...args: unknown[]): this {
    const [key, ctor, deps, options] = classArguments(args);
    if (typeof ctor !== 'function') {
      throw new RegistrationError(
        `The class for ${describeKey(key)} must be a constructor.`,
      );
    }
    const Class = ctor as new (...args: unknown[]) => unknown;
    if (deps === undefined) {
      if (Class.length > 0) {
        throw new RegistrationError(
          `${describeKey(Class)} takes constructor arguments: name the services to pass, in order, such as class(${Class.name || 'Service'}, [Dependency]), or register it with factory.`,
        );
      }
      return this.#factory(key, () => new Class(), options, undefined);
    }
    if (!Array.isArray(deps) || !deps.every(isKey)) {
      throw new RegistrationError(
        `The dependencies of ${describeKey(key)} must be an array of keys (classes, tokens, strings or symbols).`,
      );
    }
    if (deps.length < Class.length) {
      throw new RegistrationError(
        `${describeKey(Class)} takes ${String(Class.length)} constructor arguments, but ${String(deps.length)} ${deps.length === 1 ? 'key was' : 'keys were'} given for ${describeKey(key)}.`,
      );
    }
    const keys: readonly Key[] = Object.freeze([...deps]);
    return this.#factory(
      key,
      (r) => new Class(...keys.map((dep) => r.get(dep))),
      options,
      keys,
    );
  }

  #factory(
    key: Key,
    factory: Factory<unknown>,
    options: RegistrationOptions<never> = {},
    deps: readonly Key[] | undefined,
  ): this {
    const { lifetime, dispose } = checkFactoryOptions(key, options);
    this.#resolution.registry.register(
      key,
      {
        kind: 'factory',
        key,
        factory,
        lifetime,
        dispose,
        deps,
        site: new Site(),
      },
      options.multi === true,
      options.override === true,
    );
    return this;
  }

  /** Make `key` resolve to whatever `target` resolves to, sharing its instance and lifetime. */
  alias<T>(
    key: Key<T>,
    target: Key<NoInfer<T>>,
    options: OverrideOptions = {},
  ): this {
    if (key === target) {
      throw new RegistrationError(
        `${describeKey(key)} cannot be an alias of itself.`,
      );
    }
    this.#resolution.registry.register(
      key,
      { kind: 'alias', target, site: new Site() },
      false,
      options.override === true,
    );
    return this;
  }

  /**
   * Check the container at startup, before serving anything: build every
   * singleton (waiting for async ones) and follow every alias, then throw one
   * `ValidationError` listing every failure, instead of failing one request
   * at a time. Scoped and transient services are not built, since that
   * would need a scope or make throwaway instances; resolve one yourself to
   * check it. The singletons it builds stay cached, as if resolved.
   *
   * Name the keys your scopes provide with `scope.value` in
   * `options.scopeValues`, so that an alias to one isn't reported as
   * pointing at nothing.
   */
  async validate(options: ValidateOptions = {}): Promise<void> {
    const failures = await validateContainer(this.#resolution, options);
    if (failures.length > 0) throw new ValidationError(failures);
  }

  /**
   * Call `observer` as each service is created (by any factory, in the
   * container or a scope) and as each disposal closes one, with how long it
   * took: what a server logs to show where startup time goes, or to name
   * the service when shutdown hangs. Returns a function that stops it. An
   * observer that throws is ignored.
   */
  observe(observer: ContainerObserver): () => void {
    this.#resolution.root.assertOpen();
    return this.#resolution.observers.add(observer);
  }

  /**
   * Start a scope: scoped services resolved from it are created once and
   * disposed with it. Give it values only it sees, such as the current
   * request, with `scope.value`.
   */
  createScope(): Scope {
    return new Scope(this.#resolution);
  }

  /**
   * Start a scope, run `work` with it, then dispose the scope, whether
   * `work` returned or threw: a unit of work, such as a job or a database
   * transaction, in one call. Give the scope its values first, with
   * `scope.value`, then resolve what the work needs. Resolves to what
   * `work` returned, once the scope is disposed.
   *
   * If `work` throws, that error is rethrown after disposal. If disposal
   * fails too, both are rethrown in an `AggregateError`, `work`'s first
   * (its `cause` is the disposal error).
   *
   * @example
   * await container.withScope((scope) =>
   *   scope.value(Database, tx).get(OrderService).create(cart),
   * );
   */
  async withScope<T>(work: (scope: Scope) => T | Promise<T>): Promise<T> {
    const scope = this.createScope();
    let result: T;
    try {
      result = await work(scope);
    } catch (error) {
      try {
        await scope.dispose();
      } catch (disposeError) {
        throw new AggregateError(
          [error, disposeError],
          'The work failed, and so did disposing its scope.',
          { cause: disposeError },
        );
      }
      throw error;
    }
    await scope.dispose();
    return result;
  }

  /**
   * Dispose every open scope, newest first, then every singleton the
   * container created, newest first, with its `dispose` hook, or else
   * `[Symbol.asyncDispose]` or `[Symbol.dispose]`. Each object is disposed
   * once, by the singleton or scoped registration that first returned it; a
   * factory that returns another service's instance does not own it. Values
   * are never disposed, even when a factory returns one. Waits for pending
   * async singletons first. Keeps going when one fails, then rethrows the
   * error (an `AggregateError` for several, scopes' included). Safe to call
   * more than once.
   */
  dispose(): Promise<void> {
    return this.#resolution.root.dispose();
  }
}

/**
 * The key, class, dependency keys and options of a `class` call, whichever
 * form it takes: a class first is its own key; after the class, an array
 * is the dependency keys.
 */
function classArguments(
  args: readonly unknown[],
): [Key, unknown, unknown, RegistrationOptions<never> | undefined] {
  const [first, second, third, fourth] = args;
  const keyed = typeof second === 'function';
  const key = first as Key;
  const ctor = keyed ? second : first;
  const rest = keyed ? [third, fourth] : [second, third];
  const deps = Array.isArray(rest[0]) ? rest[0] : undefined;
  const options = (deps === undefined ? rest[0] : rest[1]) as
    RegistrationOptions<never> | undefined;
  return [key, ctor, deps, options];
}
