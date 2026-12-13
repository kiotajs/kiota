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
  type StopOptions,
} from './engine.js';
import { ApplicationError } from './errors.js';
import { ExceptionHandlers } from './exceptions.js';
import { HttpError } from './http.js';
import { Log, defaultLogger, type Logger } from './log.js';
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
  CallParams,
  ApplicationSetup,
  ExceptionHandler,
  GroupOptions,
  HandlerLike,
  InputOf,
  InterceptorLike,
  JoinPath,
  LifecycleHook,
  Module,
  ReadyHook,
  ResponseHook,
  RouteInfo,
  RouteOptions,
  Routes,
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
export class Application<Req = unknown, Res = unknown>
  implements ApplicationSetup<Req, Res>, AsyncDisposable
{
  // The setup members are documented on `ApplicationSetup` and `Routes`,
  // which editors show for these members too.
  readonly container: Container;
  readonly engine: HttpEngine<Req, Res>;
  readonly log: Logger;
  readonly prefix = '';
  readonly #routes: Route<Req, Res>[] = [];
  readonly #root: RouteGroup<Req, Res>;
  readonly #onConfigured: LifecycleHook[] = [];
  readonly #onStart: LifecycleHook[] = [];
  readonly #onStop: LifecycleHook[] = [];
  readonly #onReady: ReadyHook[] = [];
  readonly #onStopping: LifecycleHook[] = [];
  readonly #onResponse: ResponseHook<Req, Res>[] = [];
  readonly #exceptions = new ExceptionHandlers<Req, Res>();
  readonly #stopTimeout: number | undefined;
  readonly #configSource: ConfigSources;
  readonly #config: ConfigEntry[] = [];
  readonly #scopeValues = new Set<Key>();
  readonly #validateScoped: boolean;
  readonly #validateResponses: ResponseValidation;
  #state: State = 'configuring';
  /** Whether `start` ran the start hooks, so `stop` runs the stop hooks. */
  #hooksStarted = false;
  /** Whether `stop` ran the stopping hooks, so a retried `stop` doesn't run them again. */
  #stoppingRan = false;
  #starting: Promise<unknown> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(engine: HttpEngine<Req, Res>, options: ApplicationOptions = {}) {
    this.engine = engine;
    this.container = options.container ?? new Container();
    this.#stopTimeout = options.stopTimeout;
    this.#validateScoped = options.validateScoped === true;
    this.#validateResponses = checkResponseValidation(
      options.validateResponses ?? 'off',
    );
    this.#configSource = options.config ?? process.env;
    this.log = options.log ?? defaultLogger();
    this.container.value(Log, this.log);
    this.#root = new RouteGroup<Req, Res>(
      '',
      [],
      {},
      (route) => {
        this.#addRoute(route);
      },
      (action) => {
        this.#assertConfiguring(action);
      },
    );
  }

  install(module: Module<Req, Res>): this {
    this.#assertConfiguring('install a module');
    module(this);
    return this;
  }

  intercept(interceptor: InterceptorLike<Req, Res>): this {
    this.#root.intercept(interceptor);
    return this;
  }

  route<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    method: HttpMethod,
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    this.#root.route(method, path, handler as HandlerLike<Req, Res>, options);
    return this;
  }

  get<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    return this.route('GET', path, handler, options);
  }

  post<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    return this.route('POST', path, handler, options);
  }

  put<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    return this.route('PUT', path, handler, options);
  }

  patch<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    return this.route('PATCH', path, handler, options);
  }

  delete<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
  >(
    path: Path,
    handler: HandlerLike<
      Req,
      Res,
      CallParams<'', Path, InputOf<NoInfer<O>>>,
      InputOf<NoInfer<O>>
    >,
    options?: O,
  ): this {
    return this.route('DELETE', path, handler, options);
  }

  group<Path extends string>(
    prefix: Path,
    define: (group: Routes<Req, Res, JoinPath<'', NoInfer<Path>>>) => void,
  ): this;
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (group: Routes<Req, Res, JoinPath<'', NoInfer<Path>>>) => void,
  ): this;
  group(
    prefix: string,
    // `never`: each overload's callback takes its own prefix's routes.
    optionsOrDefine: GroupOptions | ((group: never) => void),
    define?: (group: never) => void,
  ): this {
    type Define = (group: Routes<Req, Res, string>) => void;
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
    if (this.#config.some((entry) => entry.key === key)) {
      throw new ApplicationError(
        `Configuration for ${describeKey(key)} is already registered.`,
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

  onConfigured(hook: LifecycleHook): this {
    this.#assertConfiguring('add a configured hook');
    this.#onConfigured.push(hook);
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

  onResponse(hook: ResponseHook<Req, Res>): this {
    this.#assertConfiguring('add a response hook');
    this.#onResponse.push(hook);
    return this;
  }

  exception<E>(
    type: AbstractConstructor<E>,
    handler: ExceptionHandler<E, Req, Res>,
  ): this;
  exception(type: AbstractConstructor<unknown>, status: number): this;
  exception<E>(
    type: AbstractConstructor<E>,
    handler: ExceptionHandler<E, Req, Res> | number,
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
   * the scoped services too with `validateScoped`), check that every handler
   * and interceptor key is registered, run the configured hooks, hand the
   * routes to the engine, run the start hooks, start listening, log the
   * address and run the ready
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
    await this.container.validate({
      scopeValues: [
        this.engine.request,
        this.engine.response,
        ...this.#scopeValues,
      ],
      scoped: this.#validateScoped,
    });
    const appInterceptors = RouteGroup.ownInterceptors(this.#root);
    assertKeysRegistered(this.#routes, appInterceptors, this.container);
    // Before the routes, so the engine can set up middleware that must come
    // first from the configuration just read.
    for (const hook of this.#onConfigured) await hook();
    const pipeline = new RequestPipeline(
      this.engine,
      this.container,
      this.#exceptions,
      this.#onResponse,
      this.log,
      new ResponseChecker(this.#validateResponses, this.log),
    );
    for (const route of this.#routes) {
      const interceptors = route.interceptors.flat();
      this.engine.route({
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
    this.engine.fallback((request, response) =>
      pipeline.handle(notFound, appInterceptors, request, response),
    );
    // Start hooks run once the engine has accepted every route, so a path it
    // refuses fails `start` before they have any effect; nothing listens yet.
    this.#hooksStarted = true;
    for (const hook of this.#onStart) await hook();
    const address = await this.engine.start({ ...options, log: this.log });
    this.#state = 'started';
    this.log.info(`Listening on ${addressUrl(address)}`);
    for (const hook of this.#onReady) await hook(address);
    return address;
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
          for (const hook of this.#onStopping.toReversed()) {
            try {
              await hook();
            } catch (error) {
              errors.push(error);
            }
          }
        }
        try {
          // Async, so a synchronous throw also arrives after `#stopping` is set.
          await (async () => {
            await this.engine.stop(timeout === undefined ? {} : { timeout });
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
        for (const hook of this.#onStop.toReversed()) {
          try {
            await hook();
          } catch (error) {
            errors.push(error);
          }
        }
      }
      this.#state = 'stopped';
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
  #addRoute(route: Route<Req, Res>): void {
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
  if (mode === 'off' || mode === 'warn' || mode === 'throw') return mode;
  throw new ApplicationError(
    `validateResponses must be 'off', 'warn' or 'throw', not ${String(mode)}.`,
  );
}
