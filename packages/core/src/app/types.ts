import type {
  AbstractConstructor,
  Container,
  Key,
  Scope,
} from '../di/index.js';
import type { Schema } from './schema.js';
import type {
  ConfigKey,
  ConfigOptions,
  ConfigSchema,
  ConfigSources,
} from './config.js';
import type { EngineAddress, HttpEngine, HttpMethod } from './engine.js';
import type { Logger } from './log.js';
import type { Params, PathParams } from './params.js';
import type { RequestView } from './request.js';
import type { ServiceRef } from './service.js';

/**
 * One request as handlers and interceptors see it. Its `method`, `path`,
 * `params`, `query` and `headers` (from `RequestView`) read the request the
 * same way on every engine; `request` and `response` are the engine's own
 * objects, for the rest.
 *
 * `P` types `params`: a function handler gets the parameters of its route's
 * path, such as `{ readonly id: string }` for `/users/:id`.
 */
export interface Call<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
> extends RequestView {
  /**
   * The route's path parameters, such as `{ id: '7' }` for `/users/:id`;
   * empty when no route matched.
   */
  readonly params: P;
  /** The engine's request object. */
  readonly request: Req;
  /** The engine's response object. */
  readonly response: Res;
  /**
   * The request's scope: resolve services from it. It holds the request and
   * response under the engine's keys, and is disposed once the response is
   * sent.
   */
  readonly scope: Scope;
  /**
   * Read the request body (once, through the engine) and check it against
   * `schema`: a Standard Schema (Zod, Valibot, ArkType...) or a function
   * that returns the typed body and throws when it is invalid. An invalid
   * body answers `400` with Problem Details listing each problem under
   * `errors`.
   */
  readonly receive: <T>(schema: Schema<T>) => Promise<T>;
  /**
   * The path parameter `name`, such as `id` in `/users/:id`, as a string.
   * With `schema` (the kinds `receive` takes, such as `z.coerce.number()`),
   * it resolves to the checked value instead. A missing parameter, or one
   * the schema refuses, answers `400` with Problem Details; the errors'
   * paths start with `name`. On a route whose path is known, `name` is one
   * of its parameters, so a typo doesn't compile. Like `receive`, it needs
   * no `this`, so `({ param }) => ...` works.
   */
  param(this: void, name: ParamName<P>): string;
  param<T>(this: void, name: ParamName<P>, schema: Schema<T>): Promise<T>;
  /**
   * The query string, checked against `schema` (the kinds `receive` takes,
   * such as a Zod object with `z.coerce.number()` members). The schema gets
   * an object with a string for each key given once, and an array of
   * strings for a key given more than once. A query the schema refuses
   * answers `400` with Problem Details listing each problem under `errors`.
   */
  readonly parseQuery: <T>(schema: Schema<T>) => Promise<T>;
}

/** The names `call.param` takes: those of `P`, any string for `Params`. */
export type ParamName<P extends Params> = keyof P & string;

/**
 * Handles a request. What `handle` returns is sent as the response (by the
 * engine's `respond`): a value, or `reply(status, body)` to set the status.
 * Returning nothing (`undefined`) answers `204 No Content`, unless the
 * handler already responded itself through `call.response`; one that
 * responds later (a file, a callback) returns `responded`, so nothing is
 * sent for it. Throw an `HttpError` to answer with an error; returning one
 * answers the same way.
 *
 * A route can take one as an object, or as a service: `service(UserHandler)`
 * resolves it from each request's scope. It is also what an interceptor's
 * `next` is.
 */
export interface RequestHandler<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
> {
  handle(call: Call<Req, Res, P>): unknown;
}

/**
 * Wraps handlers, such as to log, time or authenticate requests. Call
 * `next.handle(call)` to go on to the next interceptor and finally the
 * handler, and return what it resolves to (or something else to replace
 * it). Not calling it skips the handler: respond yourself, or return a value
 * to send. `next` runs the rest once; a second call rejects with
 * `ApplicationError`. The handlers after it get the call passed in.
 *
 * `next` is a plain `RequestHandler`, so a test can call `intercept` with
 * `{ handle: () => 'stub' }`. Routes take one as an object, or as a
 * service: `service(Auth)`.
 */
export interface Interceptor<Req = unknown, Res = unknown> {
  intercept(call: Call<Req, Res>, next: RequestHandler<Req, Res>): unknown;
}

/** A handler as a function: `RequestHandler.handle` on its own. */
export type HandlerFunction<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
> = (call: Call<Req, Res, P>) => unknown;

/** An interceptor as a function: `Interceptor.intercept` on its own. */
export type InterceptorFunction<Req = unknown, Res = unknown> = (
  call: Call<Req, Res>,
  next: RequestHandler<Req, Res>,
) => unknown;

/**
 * What a route takes as its handler: a function, which is called; a
 * `RequestHandler` object, whose `handle` is called; or `service(key)`, a
 * `RequestHandler` resolved from each request's scope.
 */
export type HandlerLike<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
> =
  | HandlerFunction<Req, Res, P>
  | RequestHandler<Req, Res, P>
  | ServiceRef<RequestHandler<Req, Res, P>>;

/**
 * What `intercept` takes: a function, which is called; an `Interceptor`
 * object, whose `intercept` is called; or `service(key)`, an `Interceptor`
 * resolved from each request's scope.
 */
export type InterceptorLike<Req = unknown, Res = unknown> =
  | InterceptorFunction<Req, Res>
  | Interceptor<Req, Res>
  | ServiceRef<Interceptor<Req, Res>>;

/** Options for one route, the last argument of `route`, `get` and the rest. */
export interface RouteOptions<Req = unknown, Res = unknown> {
  /**
   * Interceptors for this route only. They run inside the app's and its
   * groups' interceptors, first listed outermost.
   */
  readonly intercept?: readonly InterceptorLike<Req, Res>[];
}

/**
 * Adds routes and interceptors: the application itself, or one of its
 * groups. `Prefix` is the group's path prefix, whose parameters its routes'
 * handlers see too.
 */
export interface Routes<
  Req = unknown,
  Res = unknown,
  Prefix extends string = '',
> {
  /**
   * Add an interceptor for every route here (in a group, every route of the
   * group), whenever the route was added. Interceptors run in the order
   * they were added, the first outermost; the app's run outside a group's.
   * The app's own also run for requests no route matched, around the 404.
   */
  intercept(interceptor: InterceptorLike<Req, Res>): this;
  /** Add a route. `path` uses the engine's syntax, such as `/users/:id`. */
  route<Path extends string>(
    method: HttpMethod,
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /** Add a `GET` route, as `route('GET', ...)`. */
  get<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /** Add a `POST` route, as `route('POST', ...)`. */
  post<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /** Add a `PUT` route, as `route('PUT', ...)`. */
  put<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /** Add a `PATCH` route, as `route('PATCH', ...)`. */
  patch<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /** Add a `DELETE` route, as `route('DELETE', ...)`. */
  delete<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<Prefix, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this;
  /**
   * Add routes under a path prefix, such as `/api`, with interceptors of
   * their own: `define` receives the group. Groups nest.
   */
  group<Path extends string>(
    prefix: Path,
    define: (group: Routes<Req, Res, `${Prefix}/${Path}`>) => void,
  ): this;
}

/** The parameters of the path `Path` in a group under `Prefix`. */
export type RouteParams<
  Prefix extends string,
  Path extends string,
> = string extends Prefix | Path
  ? Params
  : PathParams<Prefix extends '' ? Path : `${Prefix}/${Path}`>;

/** Runs as the application starts or stops. */
export type LifecycleHook = () => unknown;

/** Runs once the engine listens, with the address it listens on. */
export type ReadyHook = (address: EngineAddress) => unknown;

/** How a request ended, for `onResponse` hooks. */
export interface ResponseInfo {
  /**
   * The status sent, or `undefined` when the app couldn't answer an error
   * and left it to the engine (which usually sends a `500`, or cuts a
   * response already begun).
   */
  readonly status: number | undefined;
  /**
   * What a handler, an interceptor or a service threw, whether an exception
   * handler or `HttpError` answered it or not. Absent when nothing threw.
   */
  readonly error?: unknown;
  /** Milliseconds from the start of the request's handling until it was answered. */
  readonly duration: number;
}

/**
 * Runs once each request is answered, such as to log or measure it: with
 * the call (its scope still open) and how it ended.
 */
export type ResponseHook<Req = unknown, Res = unknown> = (
  call: Call<Req, Res>,
  info: ResponseInfo,
) => unknown;

/**
 * Turns an error a handler, an interceptor or a service threw into a
 * response, as handlers do: what it returns is sent. It can throw an
 * `HttpError` to answer with that instead.
 */
export type ExceptionHandler<E = unknown, Req = unknown, Res = unknown> = (
  error: E,
  call: Call<Req, Res>,
) => unknown;

/**
 * What a module sees of the application: everything used to set it up,
 * nothing to start or stop it.
 */
export interface ApplicationSetup<Req = unknown, Res = unknown> extends Routes<
  Req,
  Res
> {
  /** Register the app's services here. */
  readonly container: Container;
  /** The engine that serves the app. */
  readonly engine: HttpEngine<Req, Res>;
  /** Where the app reports; services get it from the container as `Log`. */
  readonly log: Logger;
  /** Run a module now, to add its services, routes and interceptors. */
  install(module: Module<Req, Res>): this;
  /**
   * Register configuration under `key`, read from the app's config source
   * (`ApplicationOptions.config`, by default `process.env`) and checked
   * against `schema` as the app starts, before the container is validated.
   * Services take it as a dependency like any value. If any configuration
   * is invalid, `start` fails with one `ConfigError` listing every problem.
   * The value is frozen: its plain objects and arrays can't be changed.
   *
   * Pass a `ConfigKey`, which carries its schema and section, or a key with
   * a schema; with `options.section`, the schema checks only that top-level
   * key of the source, such as `'mail'`.
   */
  config<T>(key: ConfigKey<T>): this;
  config<T>(
    key: Key<T>,
    schema: ConfigSchema<T>,
    options?: ConfigOptions,
  ): this;
  /**
   * Run `hook` as the app starts: after the container is validated, before
   * the engine listens, so no request arrives before it is done. Hooks run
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
  onStop(hook: LifecycleHook): this;
  /**
   * Run `hook` once each request is answered, unmatched ones included, with
   * the status sent and the error thrown, if any. Unlike an interceptor, it
   * sees the response the exception handlers made. It runs before the
   * request's scope is disposed, in the order added; an error it throws
   * goes to the engine.
   */
  onResponse(hook: ResponseHook<Req, Res>): this;
  /**
   * Answer errors of class `type` (and its subclasses) with `handler`. The
   * most specific class registered wins. An `HttpError` goes only to a
   * handler for `HttpError` or a subclass, never to one for a base class
   * such as `Error`. Registering `HttpError` replaces the Problem Details
   * response, the 404 included; the errors its handler returns nothing for
   * keep their Problem Details, and a plain value it returns is sent with
   * the error's status.
   */
  exception<E>(
    type: AbstractConstructor<E>,
    handler: ExceptionHandler<E, Req, Res>,
  ): this;
  /**
   * Answer errors of class `type` (and its subclasses) with `status`, an
   * error status such as `404`: as if the handler threw
   * `new HttpError(status, error.message)`. For a client error (`4xx`) the
   * message becomes the Problem Details' `detail`, so it reaches the
   * client; a server error (`5xx`) sends no `detail`, since its message is
   * about the server. Write a handler to send something else.
   */
  exception(type: AbstractConstructor<unknown>, status: number): this;
}

/**
 * A piece of an application: it registers the services, routes and
 * interceptors of one feature. A plugin with settings is a function that
 * takes them and returns a module.
 *
 * Write a `Module` (with `unknown` request and response) to use it on any
 * engine, or one for an engine's types, such as `ExpressModule`, to use them.
 */
export type Module<Req = unknown, Res = unknown> = (
  app: ApplicationSetup<Req, Res>,
) => void;

/** Options for `new Application(engine, options)`. */
export interface ApplicationOptions {
  /** The container to use. Defaults to a new one. The application disposes it on `stop`. */
  readonly container?: Container;
  /**
   * How long `stop` waits, in milliseconds, for requests in flight before
   * the engine closes their connections. Defaults to waiting for as long as
   * they take; `stop({ timeout })` overrides it.
   */
  readonly stopTimeout?: number;
  /**
   * Where `app.config` reads configuration from. Defaults to `process.env`;
   * pass an object in tests, such as `{ DATABASE_URL: 'memory:' }`, or a
   * list, such as `[fileSettings, process.env]`, merged as the app starts
   * so that a later source overrides an earlier one (see `mergeConfig`).
   */
  readonly config?: ConfigSources;
  /**
   * Where the app and its engine report: the address they listen on, and
   * errors no one else can answer. It is `app.log`, and the container holds
   * it under the `Log` key. Defaults to `console`, quiet when `NODE_ENV` is
   * `test`.
   */
  readonly log?: Logger;
}
