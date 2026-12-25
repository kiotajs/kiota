import type { AbstractConstructor, Container, Key } from '../../di/index.js';
import type { ConfigKey } from '../config.js';
import type { HttpEngine } from '../../engine/contract.js';
import type { ProblemOptions } from '../../http/problem.js';
import type { HttpMethod } from '../../http/request.js';
import type { ApplicationAddress } from '../address.js';
import type { JoinPath, RouteParams } from '../../http/params.js';
import type { Logger } from '../log.js';
import type { InputOf, RouteInputSchemas } from '../request/contract.js';
import type {
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
  ResponseHook,
} from '../request/handlers.js';
import type { CheckReturn } from './check-return.js';
import type { GroupOptions, RouteInfo, RouteOptions } from './route.js';

/**
 * What a route method (`get`, `post`...) takes as its handler: a
 * `HandlerLike` typed from the route's prefix, path and options, whose
 * return `R` must fit the schemas the options' `responses` document (see
 * `CheckReturn`).
 */
export type RouteHandler<
  E extends HttpEngine,
  Prefix extends string,
  Path extends string,
  O extends RouteInputSchemas,
  R,
> = HandlerLike<E, RouteParams<Prefix, Path>, InputOf<NoInfer<Given<O>>>, R> &
  CheckReturn<NoInfer<O>, NoInfer<R>>;

/**
 * The route options `O`, or no options while TypeScript hasn't inferred
 * them (it stands `never` in for them then). Without it, a handler made by
 * a call, such as `inject([...], (service, call) => ...)` on a route with
 * no options, would get no type for its call.
 */
type Given<O> = [O] extends [never] ? RouteInputSchemas : O;

/**
 * Adds routes and interceptors: the application itself, or one of its
 * groups. `Prefix` is the group's path prefix, whose parameters its routes'
 * handlers see too. `E` is the engine, whose request and response objects
 * the handlers get as `call.request` and `call.response`; leave it out for
 * routes that work on any engine.
 *
 * Type a function that adds a group's routes from a file of its own with
 * the group's prefix, `Routes<'/admin'>`, or with a pattern, such as
 * ``Routes<`${string}/:shopId`>``, to fit any prefix that ends that way.
 */
export interface Routes<
  Prefix extends string = '',
  E extends HttpEngine = HttpEngine,
> {
  /**
   * The path prefix of these routes, such as `/admin/shops/:shopId` in a
   * group (the enclosing groups' prefixes included), or `''` for the app.
   * A module installed in a group reads the group's prefix here, so where
   * the routes' types say no prefix (the app, a module) it is a `string`.
   */
  readonly prefix: Prefix extends '' ? string : Prefix;
  /**
   * Add an interceptor for every route here (in a group, every route of the
   * group), whenever the route was added. Interceptors run in the order
   * they were added, the first outermost; the app's run outside a group's.
   * The app's own also run for requests no route matched, around the 404.
   */
  intercept(interceptor: InterceptorLike<E>): this;
  /**
   * Run a module now, to add its services, routes and interceptors. In a
   * group, the module's routes, interceptors and exception handlers go
   * into the group: they take its prefix, its documentation and its
   * interceptors, such as one that puts an admin API's OpenAPI document
   * behind authentication. Everything else the module adds (services,
   * configuration, hooks) is the app's, wherever it is installed.
   */
  install(module: Module<E>): this;
  /**
   * Add a route. `path` is made of literal segments, `:name` parameters and
   * a last `*name` wildcard, such as `/users/:id` or `/files/*path`, on
   * every engine; case and one trailing slash are ignored.
   * `options` can declare input schemas (`body`, `query`, `params`), which
   * are checked before the handler runs and type what it reads, the
   * `responses` it sends, and documentation (`docs`), which `app.routes()`
   * lists.
   */
  route<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `GET` route, as `route('GET', ...)`. */
  get<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `POST` route, as `route('POST', ...)`. */
  post<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `PUT` route, as `route('PUT', ...)`. */
  put<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `PATCH` route, as `route('PATCH', ...)`. */
  patch<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `DELETE` route, as `route('DELETE', ...)`. */
  delete<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /**
   * Add routes under a path prefix, such as `/api`, with interceptors of
   * their own: `define` receives the group. Groups nest. A helper that
   * adds a group's routes from another file can be typed with the prefix,
   * `Routes<'/shops/:shopId'>`, so its handlers see the prefix's
   * parameters; or with a pattern, such as
   * `` Routes<`${string}/:shopId`> ``, to fit any prefix that ends that
   * way.
   */
  group<Path extends string>(
    prefix: Path,
    define: (group: Routes<JoinPath<Prefix, NoInfer<Path>>, E>) => void,
  ): this;
  /**
   * Add routes under a path prefix, passing `options` (`responses`, `docs`)
   * on to each of them.
   */
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (group: Routes<JoinPath<Prefix, NoInfer<Path>>, E>) => void,
  ): this;
  /**
   * Answer errors of class `type` (and its subclasses) with `handler`, for
   * the routes here: on the app, every request, the 404 included; in a
   * group, the group's routes, before the app's handlers. The nearest
   * level with a handler for the error wins (the route's innermost group
   * first), and within one level the most specific class. An `HttpError`
   * goes only to a handler for `HttpError` or a subclass, never to one for
   * a base class such as `Error`. Registering `HttpError` replaces the
   * Problem Details response; the errors its handler returns nothing for
   * keep their Problem Details, and a plain value it returns is sent with
   * the error's status.
   */
  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, E>,
  ): this;
  /**
   * Answer errors of class `type` (and its subclasses) with `status`, an
   * error status such as `404`: as if the handler threw
   * `new HttpError(status, error.message)`. For a client error (`4xx`) the
   * message becomes the Problem Details' `detail`, so it reaches the
   * client; a server error (`5xx`) sends no `detail`, since its message is
   * about the server. `options` sets the problem's `type` and `title`, so
   * that clients can tell apart errors with the same status. Write a
   * handler to send something else.
   */
  exception(
    type: AbstractConstructor<unknown>,
    status: number,
    options?: ProblemOptions,
  ): this;
}

/** Runs as the application starts or stops. */
export type LifecycleHook = () => unknown;

/** Runs once the engine listens, with the address it listens on. */
export type ReadyHook = (address: ApplicationAddress) => unknown;

/**
 * What a module sees of the application: everything used to set it up,
 * nothing to start or stop it.
 */
export interface ApplicationSetup<
  E extends HttpEngine = HttpEngine,
> extends Routes<'', E> {
  /**
   * The routes added so far, in order, with their full paths, input
   * schemas and documentation (merged with their groups'), for tools that
   * describe the app, such as `@kiotajs/openapi`. Read it in an `onStart`
   * hook to see every route.
   */
  routes(): readonly RouteInfo[];
  /** Register the app's services here. */
  readonly container: Container;
  /**
   * The engine that serves the app, typed as the app's engine: in an
   * `ExpressModule`, the `ExpressEngine`, so a module can add Express
   * middleware to `app.engine.express`.
   */
  readonly engine: E;
  /** Where the app reports; services get it from the container as `Log`. */
  readonly log: Logger;
  /**
   * Aborts as the app stops: after the `onStopping` hooks, as the engine
   * begins to wait for the requests in flight. End long responses then,
   * such as event streams and long polls, since `stop` waits for them until
   * its timeout. Its `reason` is an `HttpError` 503, which answers a request
   * whose work rejects with it. Services get it from the container as
   * `StopSignal`.
   */
  readonly stopSignal: AbortSignal;
  /**
   * Register the configuration `key` stands for, read from the app's
   * config source (`ApplicationOptions.config`, by default `process.env`)
   * and checked against the key's schema (only its `section` of the source,
   * when it has one) as the app starts, before the container is built.
   * Services take it as a dependency like any value. If any configuration
   * is invalid, `start` fails with one `ConfigError` listing every problem.
   * The value is frozen: its plain objects and arrays can't be changed.
   * Registering the same key again does nothing, so modules that share a
   * setting can each register it.
   */
  config(key: ConfigKey<unknown>): this;
  /**
   * Name a key that an interceptor gives each request's scope with
   * `call.scope.value`, such as the signed-in user, as the module that adds
   * the interceptor knows it. `start` then counts the key as provided by
   * every request scope: an alias to it isn't reported as pointing at
   * nothing, and with `ApplicationOptions.buildScoped` the scoped
   * services that need it are checked with a stand-in for it. The engine's
   * request and response keys are always counted. Declaring a key twice is
   * harmless.
   */
  declareScopeValue(key: Key): this;
  /**
   * Run `hook` as the app starts: once the configuration is read, the
   * container built and the routes handed to the engine, before the
   * engine listens, so no request arrives before it is done. Set up the
   * engine from configuration here, such as Express middleware whose
   * options (CORS origins, say) come from `app.config`: `ExpressEngine`
   * adds the routes to Express as it starts listening, after these hooks;
   * add Express error handlers in `onReady`, after the routes. Hooks run
   * in the order they were added; if one fails, the app doesn't start.
   */
  onStart(hook: LifecycleHook): this;
  /**
   * Run `hook` once the engine listens, with its address: announce the app,
   * register it with service discovery, mark it ready. Requests may
   * already arrive. Hooks run in the order they were added; if one fails,
   * the app stops and `start` rejects.
   */
  onReady(hook: ReadyHook): this;
  /**
   * Run `hook` as a started app begins to stop, before the engine stops, so
   * requests are still served: mark the app not ready, and wait for load
   * balancers to notice. Hooks run in reverse order of adding; a failing
   * one doesn't stop the others or the shutdown, and its error is rethrown
   * by `stop`.
   */
  onStopping(hook: LifecycleHook): this;
  /**
   * Run `hook` as a started app stops: after the engine has stopped (no
   * request is running), before the container is disposed (services still
   * work). Hooks run in reverse order of adding; a failing one doesn't stop
   * the others or the disposal, and its error is rethrown by `stop`.
   */
  onStopped(hook: LifecycleHook): this;
  /**
   * Run `hook` once each request is answered, unmatched ones included, with
   * the status sent and the error thrown, if any. Unlike an interceptor, it
   * sees the response the exception handlers made. It runs before the
   * request's scope is disposed, in the order added; an error it throws
   * goes to the engine.
   */
  onResponse(hook: ResponseHook<E>): this;
}

/**
 * A piece of an application: it registers the services, routes and
 * interceptors of one feature. A plugin with settings is a function that
 * takes them and returns a module.
 *
 * Write a `Module` to use it on any engine, or one for an engine, such as
 * `Module<ExpressEngine>` (`ExpressModule`), to use its request and
 * response types and the engine itself (`app.engine`).
 */
export type Module<E extends HttpEngine = HttpEngine> = (
  app: ApplicationSetup<E>,
) => void;
