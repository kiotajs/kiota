import { Container, type AbstractConstructor, type Key } from '../di/index.js';
import { describeKey } from '../di/token.js';
import {
  ConfigKey,
  mergeConfig,
  readEntries,
  type ConfigEntry,
  type ConfigOptions,
  type ConfigSchema,
  type ConfigSources,
} from './config.js';
import {
  addressUrl,
  type EngineAddress,
  type HttpEngine,
  type HttpMethod,
  type ListenOptions,
  type RequestOf,
  type ResponseOf,
  type StopOptions,
} from './engine.js';
import { ApplicationError } from './errors.js';
import { ExceptionHandlers } from './exceptions.js';
import { HttpError } from './http.js';
import {
  Log,
  RequestLog,
  consoleLogger,
  levelEnabled,
  type Logger,
} from './log.js';
import { routeKey, shadows } from './paths.js';
import { RequestPipeline } from './pipeline.js';
import { ResponseChecker, type ResponseValidation } from './responses.js';
import {
  RouteGroup,
  assertKeysRegistered,
  notFound,
  type Route,
} from './routing.js';
import type {
  ApplicationOptions,
  ApplicationSetup,
  ExceptionHandler,
  GroupOptions,
  HandlerLike,
  InterceptorLike,
  JoinPath,
  LifecycleHook,
  Module,
  ReadyHook,
  ResponseHook,
  RouteInfo,
  RouteOptions,
  RoutesOf,
  RouteHandler,
} from './types.js';

type State = 'configuring' | 'starting' | 'started' | 'stopped';

/**
 * An HTTP application: a DI container, routes and interceptors, served by an
 * engine such as `ExpressEngine` (@kiotajs/express).
 *
 * Build it with modules (`install`), then `start` it: it validates the
 * container, hands the routes to the engine and starts listening. Each
 * request gets its own scope, which holds the engine's request and response
 * and is disposed after the response. `stop` stops the engine, then disposes
 * the container.
 *
 * @example
 * const app = new Application(new ExpressEngine())
 *   .install(database)
 *   .install(users);
 * await app.start({ port: 3000 });
 */
export class Application<E extends HttpEngine = HttpEngine>
  implements ApplicationSetup<E>, AsyncDisposable
{
  // The setup members are documented on `ApplicationSetup` and `Routes`,
  // which editors show for these members too.
  readonly container: Container;
  readonly engine: E;
  /** `engine`, typed by its request and response objects. */
  readonly #engine: HttpEngine<RequestOf<E>, ResponseOf<E>>;
  readonly log: Logger;
  readonly prefix: string = '';
  readonly #routes: Route<RequestOf<E>, ResponseOf<E>>[] = [];
  readonly #root: RouteGroup<RequestOf<E>, ResponseOf<E>>;
  readonly #onStart: LifecycleHook[] = [];
  readonly #onStop: LifecycleHook[] = [];
  readonly #onReady: ReadyHook[] = [];
  readonly #onStopping: LifecycleHook[] = [];
  readonly #onResponse: ResponseHook<RequestOf<E>, ResponseOf<E>>[] = [];
  readonly #exceptions = new ExceptionHandlers<RequestOf<E>, ResponseOf<E>>();
  readonly #stopTimeout: number | undefined;
  readonly #configSource: ConfigSources;
  readonly #config: ConfigEntry[] = [];
  readonly #scopeValues = new Set<Key>();
  readonly #checkScoped: boolean;
  readonly #checkResponses: ResponseValidation;
  #state: State = 'configuring';
  /** Whether `start` ran the start hooks, so `stop` runs the stop hooks. */
  #hooksStarted = false;
  /** Whether `stop` ran the stopping hooks, so a retried `stop` doesn't run them again. */
  #stoppingRan = false;
  #starting: Promise<unknown> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(engine: E, options: ApplicationOptions = {}) {
    this.engine = engine;
    // What `RequestOf` and `ResponseOf` read off any engine.
    this.#engine = engine as HttpEngine as HttpEngine<
      RequestOf<E>,
      ResponseOf<E>
    >;
    this.container = options.container ?? new Container();
    this.#stopTimeout = options.stopTimeout;
    this.#checkScoped = options.checks?.scoped === true;
    this.#checkResponses = checkResponseValidation(
      options.checks?.responses ?? 'off',
    );
    this.#configSource = options.config ?? process.env;
    this.log = options.log ?? consoleLogger();
    this.container.value(Log, this.log);
    this.#root = new RouteGroup<RequestOf<E>, ResponseOf<E>>(
      '',
      [],
      {},
      (route) => {
        this.#addRoute(route);
      },
      (action) => {
        this.#assertConfiguring(action);
      },
      (module, group) => {
        (module as Module<E>)(this.#setupFor(group));
      },
    );
  }

  install(module: Module<E>): this {
    this.#root.install(module as never);
    return this;
  }

  /**
   * The app as a module installed in `group` sees it: routes and
   * interceptors go into the group, everything else to the app.
   */
  #setupFor(
    group: RouteGroup<RequestOf<E>, ResponseOf<E>>,
  ): ApplicationSetup<E> {
    if (group === this.#root) return this;
    // Each member forwards its arguments, as `ApplicationSetup` types
    // them, to the group or the app, and returns the setup for chaining.
    type Method = (...args: never[]) => unknown;
    const to =
      (target: object, name: string) =>
      (...args: never[]): unknown => {
        (Reflect.get(target, name) as Method).apply(target, args);
        return setup;
      };
    const own = (name: string) => to(group, name);
    const app = (name: string) => to(this, name);
    const setup = {
      prefix: group.prefix,
      container: this.container,
      engine: this.engine,
      log: this.log,
      routes: () => this.routes(),
      install: own('install'),
      intercept: own('intercept'),
      route: own('route'),
      get: own('get'),
      post: own('post'),
      put: own('put'),
      patch: own('patch'),
      delete: own('delete'),
      group: own('group'),
      config: app('config'),
      declareScopeValue: app('declareScopeValue'),
      onStart: app('onStart'),
      onReady: app('onReady'),
      onStopping: app('onStopping'),
      onStop: app('onStop'),
      onResponse: app('onResponse'),
      exception: app('exception'),
    } satisfies Record<keyof ApplicationSetup<E>, unknown>;
    return setup as unknown as ApplicationSetup<E>;
  }

  intercept(interceptor: InterceptorLike<RequestOf<E>, ResponseOf<E>>): this {
    this.#root.intercept(interceptor);
    return this;
  }

  route<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    this.#root.route(
      method,
      path,
      handler as HandlerLike<RequestOf<E>, ResponseOf<E>>,
      options,
    );
    return this;
  }

  get<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    return this.route('GET', path, handler, options);
  }

  post<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    return this.route('POST', path, handler, options);
  }

  put<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    return this.route('PUT', path, handler, options);
  }

  patch<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    return this.route('PATCH', path, handler, options);
  }

  delete<
    Path extends string,
    const O extends RouteOptions<RequestOf<E>, ResponseOf<E>> = RouteOptions<
      RequestOf<E>,
      ResponseOf<E>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<RequestOf<E>, ResponseOf<E>, '', Path, O, R>,
    options?: O,
  ): this {
    return this.route('DELETE', path, handler, options);
  }

  group<Path extends string>(
    prefix: Path,
    define: (
      group: RoutesOf<
        RequestOf<E>,
        ResponseOf<E>,
        JoinPath<'', NoInfer<Path>>,
        E
      >,
    ) => void,
  ): this;
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (
      group: RoutesOf<
        RequestOf<E>,
        ResponseOf<E>,
        JoinPath<'', NoInfer<Path>>,
        E
      >,
    ) => void,
  ): this;
  group(
    prefix: string,
    // `never`: each overload's callback takes its own prefix's routes.
    optionsOrDefine: GroupOptions | ((group: never) => void),
    define?: (group: never) => void,
  ): this {
    type Define = (
      group: RoutesOf<RequestOf<E>, ResponseOf<E>, string>,
    ) => void;
    this.#root.group(
      prefix,
      optionsOrDefine as GroupOptions | Define,
      define as Define | undefined,
    );
    return this;
  }

  routes(): readonly RouteInfo[] {
    return Object.freeze(this.#routes.map((route) => route.info));
  }

  config<T>(key: ConfigKey<T>): this;
  config<T>(
    key: Key<T>,
    schema: ConfigSchema<T>,
    options?: ConfigOptions,
  ): this;
  config<T>(
    key: Key<T>,
    schema?: ConfigSchema<T>,
    options: ConfigOptions = {},
  ): this {
    this.#assertConfiguring('add configuration');
    if (schema === undefined) {
      if (!(key instanceof ConfigKey)) {
        throw new ApplicationError(
          `Configuration for ${describeKey(key)} needs a schema: pass one, or use a ConfigKey.`,
        );
      }
      return this.config(key, key.schema as ConfigSchema<T>, {
        section: key.section,
      });
    }
    const existing = this.#config.find((entry) => entry.key === key);
    if (existing !== undefined) {
      // Modules that share a setting can each ask for it: the same key,
      // schema and section a second time is the same configuration.
      if (existing.schema === schema && existing.section === options.section) {
        return this;
      }
      throw new ApplicationError(
        `Configuration for ${describeKey(key)} is already registered, with another schema or section.`,
      );
    }
    this.#config.push({ key, schema, section: options.section });
    return this;
  }

  declareScopeValue(key: Key): this {
    this.#assertConfiguring('declare a scope value');
    this.#scopeValues.add(key);
    return this;
  }

  onStart(hook: LifecycleHook): this {
    this.#assertConfiguring('add a start hook');
    this.#onStart.push(hook);
    return this;
  }

  onStop(hook: LifecycleHook): this {
    this.#assertConfiguring('add a stop hook');
    this.#onStop.push(hook);
    return this;
  }

  onReady(hook: ReadyHook): this {
    this.#assertConfiguring('add a ready hook');
    this.#onReady.push(hook);
    return this;
  }

  onStopping(hook: LifecycleHook): this {
    this.#assertConfiguring('add a stopping hook');
    this.#onStopping.push(hook);
    return this;
  }

  onResponse(hook: ResponseHook<RequestOf<E>, ResponseOf<E>>): this {
    this.#assertConfiguring('add a response hook');
    this.#onResponse.push(hook);
    return this;
  }

  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, RequestOf<E>, ResponseOf<E>>,
  ): this;
  exception(type: AbstractConstructor<unknown>, status: number): this;
  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, RequestOf<E>, ResponseOf<E>> | number,
  ): this {
    this.#assertConfiguring('add an exception handler');
    this.#exceptions.add(
      type,
      typeof handler === 'number' ? answerWith(handler) : handler,
    );
    return this;
  }

  /**
   * Read the configuration, validate the container (with the engine's
   * request and response keys and the declared keys as scope values, and
   * the scoped services too with `checks.scoped`), check that every handler
   * and interceptor key is registered, hand the routes to the engine, run
   * the start hooks, start listening, log the address and run the ready
   * hooks. If any step fails, the app is stopped (its container disposed)
   * and the error is rethrown. An app starts once.
   */
  async start(options: ListenOptions = {}): Promise<EngineAddress> {
    this.#assertConfiguring('start');
    this.#state = 'starting';
    const starting = this.#start(options);
    this.#starting = starting;
    try {
      return await starting;
    } catch (error) {
      await this.#shutdown(false).catch(() => undefined);
      throw error;
    }
  }

  async #start(options: ListenOptions): Promise<EngineAddress> {
    const config = await readEntries(
      this.#config,
      mergeConfig(this.#configSource),
    );
    for (const [key, value] of config) this.container.value(key, value);
    this.#trace(() => `Read ${String(config.size)} configuration entries`);
    const scopeValues = [
      this.#engine.request,
      this.#engine.response,
      RequestLog,
      ...this.#scopeValues,
    ];
    await this.container.validate({
      scopeValues,
      scoped: this.#checkScoped,
    });
    this.#trace(() =>
      this.#checkScoped
        ? 'Validated the container, scoped services included'
        : 'Validated the container',
    );
    const appInterceptors = RouteGroup.ownInterceptors(this.#root);
    assertKeysRegistered(
      this.#routes,
      appInterceptors,
      this.container,
      scopeValues,
    );
    const responses = new ResponseChecker(this.#checkResponses, this.log);
    responses.prepare(this.#routes.map((route) => route.info));
    const pipeline = new RequestPipeline(
      this.#engine,
      this.container,
      this.#exceptions,
      this.#onResponse,
      this.log,
      responses,
    );
    for (const route of this.#routes) {
      const interceptors = route.interceptors.flat();
      this.#trace(() => {
        const count = interceptors.length;
        return `Route ${route.method} ${route.path}${count === 0 ? '' : `, with ${String(count)} interceptor${count === 1 ? '' : 's'}`}`;
      });
      this.#engine.route({
        method: route.method,
        path: route.path,
        handle: (request, response) =>
          pipeline.handle(
            route.handler,
            interceptors,
            request,
            response,
            route.info,
          ),
      });
    }
    // Unmatched requests go through the app's own interceptors to a 404.
    this.#engine.fallback((request, response) =>
      pipeline.handle(notFound, appInterceptors, request, response),
    );
    // Start hooks run once the engine has accepted every route, so a path it
    // refuses fails `start` before they have any effect; nothing listens yet.
    this.#hooksStarted = true;
    this.#traceHooks('start', this.#onStart);
    for (const hook of this.#onStart) await hook();
    const address = await this.#engine.start({ ...options, log: this.log });
    this.#state = 'started';
    this.log.info(`Listening on ${addressUrl(address)}`);
    this.#traceHooks('ready', this.#onReady);
    for (const hook of this.#onReady) await hook(address);
    return address;
  }

  /**
   * Log `message()` at trace, building it only when trace is on. Best
   * effort: a logger that throws never fails starting or stopping.
   */
  #trace(message: () => string): void {
    try {
      if (levelEnabled(this.log, 'trace')) this.log.trace(message());
    } catch {
      // Tracing is not worth failing for.
    }
  }

  #traceHooks(kind: string, hooks: readonly unknown[]): void {
    if (hooks.length === 0) return;
    this.#trace(
      () =>
        `Running ${String(hooks.length)} ${kind} hook${hooks.length === 1 ? '' : 's'}`,
    );
  }

  /**
   * Run the stopping hooks (while requests are still served), stop the
   * engine, letting in-flight requests finish, run the stop hooks, then
   * dispose the container. Waits for a `start` in progress first. Safe
   * to call more than once (the first call's options apply), and before
   * `start`, which then can't be called. If the engine fails to stop, the
   * container stays open (requests may still use it) and this rejects;
   * call `stop` again to retry.
   *
   * `options.timeout` (or the app's `stopTimeout`) bounds the wait for
   * requests in flight: after that many milliseconds the engine closes
   * their connections. Their handlers may still be running when the
   * container is then disposed, so services they use can fail with
   * `DisposedError`; the client has lost the response either way.
   */
  stop(options: StopOptions = {}): Promise<void> {
    return this.#shutdown(true, options.timeout ?? this.#stopTimeout);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.stop();
  }

  #shutdown(waitForStart: boolean, timeout?: number): Promise<void> {
    this.#stopping ??= (async () => {
      if (waitForStart && this.#starting !== undefined) {
        // A failed start stops the app itself; nothing is left to wait on.
        await this.#starting.catch(() => undefined);
      }
      const errors: unknown[] = [];
      if (this.#state === 'started') {
        if (!this.#stoppingRan) {
          this.#stoppingRan = true;
          this.#traceHooks('stopping', this.#onStopping);
          for (const hook of this.#onStopping.toReversed()) {
            try {
              await hook();
            } catch (error) {
              errors.push(error);
            }
          }
        }
        this.#trace(() =>
          timeout === undefined
            ? 'Stopping the engine'
            : `Stopping the engine, waiting at most ${String(timeout)}ms for requests in flight`,
        );
        try {
          // Async, so a synchronous throw also arrives after `#stopping` is set.
          await (async () => {
            await this.#engine.stop(timeout === undefined ? {} : { timeout });
          })();
        } catch (error) {
          // Requests may still be running: keep the container, and let a
          // later `stop` try again.
          this.#stopping = undefined;
          if (errors.length > 0) {
            throw new AggregateError(
              [error, ...errors],
              'Stopping the application failed.',
              { cause: error },
            );
          }
          throw error;
        }
      }
      if (this.#hooksStarted) {
        this.#traceHooks('stop', this.#onStop);
        for (const hook of this.#onStop.toReversed()) {
          try {
            await hook();
          } catch (error) {
            errors.push(error);
          }
        }
      }
      this.#state = 'stopped';
      this.#trace(() => 'Disposing the container');
      await this.container.dispose().catch((error: unknown) => {
        errors.push(error);
      });
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, 'Stopping the application failed.');
      }
    })();
    return this.#stopping;
  }

  /**
   * Keep `route`, unless a route added before it, with the same method,
   * matches every path it does: it would never run. Engines match routes in
   * the order they were added, and paths compare as Express matches them:
   * ignoring case, one trailing slash and the names of parameters.
   */
  #addRoute(route: Route<RequestOf<E>, ResponseOf<E>>): void {
    const key = routeKey(route);
    if (this.#routes.some((other) => routeKey(other) === key)) {
      throw new ApplicationError(
        `The route ${route.method} ${route.path} is already registered; a second one would never run.`,
      );
    }
    const hiding = this.#routes.find((earlier) => shadows(earlier, route));
    if (hiding !== undefined) {
      throw new ApplicationError(
        `The route ${route.method} ${route.path} would never run: ${hiding.method} ${hiding.path}, added before it, matches every path it does. Add the more specific route first.`,
      );
    }
    // Express answers a HEAD request with the first route for its path that
    // has GET or HEAD, so a HEAD route after a GET one would never run.
    const get =
      route.method === 'HEAD'
        ? this.#routes.find((earlier) => {
            if (earlier.method !== 'GET') return false;
            const asHead = { ...earlier, method: 'HEAD' as const };
            return routeKey(asHead) === key || shadows(asHead, route);
          })
        : undefined;
    if (get !== undefined) {
      throw new ApplicationError(
        `The route HEAD ${route.path} would never run: GET ${get.path}, added before it, also answers HEAD requests for every path it matches. Add the HEAD route first.`,
      );
    }
    this.#routes.push(route);
  }

  #assertConfiguring(action: string): void {
    if (this.#state !== 'configuring') {
      throw new ApplicationError(
        `Cannot ${action}: the application is ${this.#state}.`,
      );
    }
  }
}

/** The exception handler for `exception(type, status)`. */
function answerWith(status: number): ExceptionHandler {
  if (!Number.isInteger(status) || status < 400 || status > 599) {
    throw new ApplicationError(
      `An exception can only be answered with an error status (400 to 599), not ${String(status)}.`,
    );
  }
  // A server error's message is about the server, not for the client.
  const shown = status < 500;
  return (error) => {
    throw new HttpError(
      status,
      shown && error instanceof Error ? error.message : undefined,
      { cause: error },
    );
  };
}

/** `mode`, if it is a `ResponseValidation`. */
function checkResponseValidation(mode: unknown): ResponseValidation {
  if (
    mode === 'off' ||
    mode === 'strip' ||
    mode === 'warn' ||
    mode === 'throw'
  ) {
    return mode;
  }
  throw new ApplicationError(
    `checks.responses must be 'off', 'strip', 'warn' or 'throw', not ${String(mode)}.`,
  );
}
