import type {
  AbstractConstructor,
  Container,
  Key,
  Scope,
} from '../di/index.js';
import type { ResponseValidation } from './responses.js';
import type { Schema, StandardSchema } from './schema.js';
import type {
  ConfigKey,
  ConfigOptions,
  ConfigSchema,
  ConfigSources,
} from './config.js';
import type {
  EngineAddress,
  HttpEngine,
  HttpMethod,
  RequestOf,
  ResponseOf,
} from './engine.js';
import type { CheckReturn } from './returns.js';
import type { LogFields, Logger } from './log.js';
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
  P extends object = Params,
  I extends RouteInput = RouteInput,
> extends Omit<RequestView, 'params'> {
  /**
   * The route's path parameters, such as `{ id: '7' }` for `/users/:id`;
   * empty when no route matched. When the route declares a `params`
   * schema, the handler gets what the schema returns instead, such as
   * `{ id: 7 }`; interceptors, which run before the check, get the
   * strings.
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
   *
   * On a route that declares a `body` schema, `receive()` with no argument
   * returns the body that schema checked before the handler ran.
   */
  readonly receive: Receive<I>;
  /**
   * The request body's bytes exactly as they arrived, such as to check a
   * webhook's signature, which covers them and not the parsed value: an
   * empty array when there is no body. It works whether or not `receive`
   * read the body too. It rejects with an `ApplicationError` when the
   * engine didn't keep the bytes (see your engine's docs; `ExpressEngine`
   * keeps them for the bodies its default app parses, or with
   * `keepRawBody`).
   */
  rawBody(this: void): Promise<Uint8Array>;
  /**
   * Aborts when the client goes away before the response is complete, such
   * as a closed browser tab or a client timeout, or when `stop` ends the
   * request: pass it to slow work, such as `fetch(url, { signal })` or a
   * database query that takes one, so the work stops with the request. Its
   * `reason` is a `DOMException` named `AbortError`. An error that is that
   * reason, as `fetch` and `signal.throwIfAborted()` reject with, ends the
   * request quietly: nobody is there to answer, so it isn't logged as a
   * failure or left to the engine. It never aborts on an engine that
   * can't tell (see `HttpEngine.signal`).
   */
  readonly signal: AbortSignal;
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
   *
   * On a route that declares a `query` schema, `parseQuery()` with no
   * argument returns the query that schema checked before the handler ran.
   */
  readonly parseQuery: ParseQuery<I>;
  /**
   * Send the header `name` with this request's response, whatever answers
   * it: the handler's value or `reply`, an exception handler, an
   * `HttpError`'s Problem Details or the 404, such as for an interceptor
   * that sends a request id or CORS headers on every response. Setting a
   * name again replaces its value (names ignore case). A header the
   * response itself sets, such as a `reply`'s `headers` or Problem
   * Details' `content-type`, wins. Not sent when the handler responds
   * itself through `call.response`, or when an error is left to the
   * engine. Like `receive`, it needs no `this`.
   */
  setHeader(this: void, name: string, value: string): void;
  /**
   * The request's logger: the app's (`app.log`), with the fields added by
   * `addLogFields` on every line. kiota writes its own lines about the
   * request here too, such as its trace lines and a failure answered with
   * a `5xx`. Scoped services get the same logger under `RequestLog`.
   */
  readonly log: Logger;
  /**
   * Put `fields` on every later line of `log`, such as
   * `{ requestId: 'abc' }`, replacing fields of the same name. Through the
   * logger's `child` when it has one (pino's), otherwise as the last data
   * of each call.
   */
  addLogFields(this: void, fields: LogFields): void;
}

/**
 * What a schema returns once it accepts a value: `User` for a
 * `StandardSchema<User>`, or what a function schema resolves to.
 */
export type SchemaOutput<S> =
  S extends StandardSchema<infer T>
    ? T
    : S extends (value: unknown) => infer R
      ? Awaited<R>
      : never;

/**
 * What a route's handler gets as `call.params`: the output of the
 * `params` schema `O` declares, or the parameters of the route's path.
 */
export type CallParams<
  Prefix extends string,
  Path extends string,
  O extends RouteInput,
> = O extends { readonly params: infer S extends Schema<unknown> }
  ? SchemaOutput<S> extends object
    ? SchemaOutput<S>
    : Params
  : RouteParams<Prefix, Path>;

/** The input schemas `options` declares, without its other options. */
export type InputOf<O extends RouteInput> = {
  readonly [K in keyof O as K extends keyof RouteInput ? K : never]: Exclude<
    O[K],
    undefined
  >;
};

/** `call.receive`: with no argument too when the route declares `body`. */
export type Receive<I extends RouteInput = RouteInput> = I extends {
  readonly body: infer S extends Schema<unknown>;
}
  ? {
      (): Promise<SchemaOutput<S>>;
      <T>(schema: Schema<T>): Promise<T>;
    }
  : <T>(schema: Schema<T>) => Promise<T>;

/** `call.parseQuery`: with no argument too when the route declares `query`. */
export type ParseQuery<I extends RouteInput = RouteInput> = I extends {
  readonly query: infer S extends Schema<unknown>;
}
  ? {
      (): Promise<SchemaOutput<S>>;
      <T>(schema: Schema<T>): Promise<T>;
    }
  : <T>(schema: Schema<T>) => Promise<T>;

/** The names `call.param` takes: those of `P`, any string for `Params`. */
export type ParamName<P extends object> = keyof P & string;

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
  P extends object = Params,
  I extends RouteInput = RouteInput,
  R = unknown,
> {
  handle(call: Call<Req, Res, P, I>): R;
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
  P extends object = Params,
  I extends RouteInput = RouteInput,
  R = unknown,
> = (call: Call<Req, Res, P, I>) => R;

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
  P extends object = Params,
  I extends RouteInput = RouteInput,
  R = unknown,
> =
  | HandlerFunction<Req, Res, P, I, R>
  | RequestHandler<Req, Res, P, I, R>
  | ServiceRef<RequestHandler<Req, Res, P, I>>;

/**
 * What a route method (`get`, `post`...) takes as its handler: a
 * `HandlerLike` typed from the route's prefix, path and options, whose
 * return `R` must fit the schemas the options' `responses` document (see
 * `CheckReturn`).
 */
export type RouteHandler<
  Req,
  Res,
  Prefix extends string,
  Path extends string,
  O extends RouteInput,
  R,
> = HandlerLike<
  Req,
  Res,
  CallParams<Prefix, Path, InputOf<NoInfer<Given<O>>>>,
  InputOf<NoInfer<Given<O>>>,
  R
> &
  CheckReturn<NoInfer<O>, NoInfer<R>>;

/**
 * The route options `O`, or no options while TypeScript hasn't inferred
 * them (it stands `never` in for them then). Without it, a handler made by
 * a call, such as `inject([...], (service, call) => ...)` on a route with
 * no options, would get no type for its call.
 */
type Given<O> = [O] extends [never] ? RouteInput : O;

/**
 * What `intercept` takes: a function, which is called; an `Interceptor`
 * object, whose `intercept` is called; or `service(key)`, an `Interceptor`
 * resolved from each request's scope.
 */
export type InterceptorLike<Req = unknown, Res = unknown> =
  | InterceptorFunction<Req, Res>
  | Interceptor<Req, Res>
  | ServiceRef<Interceptor<Req, Res>>;

/**
 * The schemas a route declares for its input. The app checks each one
 * before the handler runs (after the interceptors), answering `400` with
 * Problem Details when it fails, and the handler gets the checked values:
 * `params` as `call.params`, the body from `receive()` and the query from
 * `parseQuery()`, both with no argument. Tools such as `@kiotajs/openapi`
 * read them from `app.routes()` to describe the route.
 */
export interface RouteInput {
  /** The request body's schema. */
  readonly body?: Schema<unknown>;
  /** The query string's schema: an object of strings, as `parseQuery` builds it. */
  readonly query?: Schema<unknown>;
  /** The path parameters' schema: an object of strings, such as `{ id: '7' }`. */
  readonly params?: Schema<unknown>;
}

/**
 * One response a route can send, for documentation: its body's schema, or
 * an object with a description, a schema, a content type and headers.
 * With `ApplicationOptions.checks.responses`, the body is checked against
 * its schema.
 */
export type ResponseDoc =
  | StandardSchema
  | {
      readonly description?: string;
      readonly schema?: StandardSchema;
      /** Defaults to `application/json`, or `application/problem+json` for an error status. */
      readonly contentType?: string;
      readonly headers?: Readonly<
        Record<
          string,
          { readonly description?: string; readonly schema?: StandardSchema }
        >
      >;
    };

/** The responses a route documents, by status, such as `{ 201: Order, 404: { description: 'No such cart' } }`. */
export interface RouteResponses {
  readonly [status: number]: ResponseDoc;
  /** Any other status. */
  readonly default?: ResponseDoc;
}

/** One security requirement: scheme names, each with the scopes it needs (`[]` for none). */
export type SecurityRequirement = Readonly<Record<string, readonly string[]>>;

/**
 * What a route says about itself, for documentation such as an OpenAPI
 * document. kiota keeps it, merged with the route's groups, and returns it
 * from `app.routes()`; it changes nothing about how the route runs.
 */
export interface RouteDoc {
  /** A short summary, such as `Complete a cart`. */
  readonly summary?: string;
  /** A longer description; Markdown is common. */
  readonly description?: string;
  /** Tags that group routes, such as `['orders']`; a group's come first. */
  readonly tags?: readonly string[];
  /** A unique name for the operation, such as `completeCart`. */
  readonly operationId?: string;
  /** Whether the route is deprecated. */
  readonly deprecated?: boolean;
  /** Leave the route out of generated documentation. It still runs. */
  readonly hidden?: boolean;
  /** The responses the route sends, by status. */
  readonly responses?: RouteResponses;
  /**
   * The security requirements the route documents, as in OpenAPI: each
   * entry names security schemes (with their scopes) that together let a
   * request in, and any one entry is enough, such as
   * `[{ bearerAuth: [] }]`. `[]` documents a route anyone can call, under a
   * document or group that requires something. A route's replaces its
   * group's. Documentation only: it checks nothing.
   */
  readonly security?: readonly SecurityRequirement[];
  /**
   * Anything else for tools to read, such as OpenAPI `x-` fields or
   * security requirements. Group and route entries are merged, the
   * route's winning.
   */
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/**
 * What a group passes on to each of its routes: tags (added before the
 * route's own), `deprecated`, `hidden` and `security` (unless the route
 * sets them), and responses and extensions (merged, the route's winning).
 */
export type GroupOptions = Pick<
  RouteDoc,
  'tags' | 'deprecated' | 'hidden' | 'security' | 'responses' | 'extensions'
>;

/** Options for one route, the last argument of `route`, `get` and the rest. */
export interface RouteOptions<Req = unknown, Res = unknown>
  extends RouteDoc, RouteInput {
  /**
   * Interceptors for this route only. They run inside the app's and its
   * groups' interceptors, first listed outermost.
   */
  readonly intercept?: readonly InterceptorLike<Req, Res>[];
}

/**
 * A route as `app.routes()` lists it: its method, its full path (group
 * prefixes included), its input schemas and its documentation, merged with
 * its groups'. Its handler and interceptors are not listed.
 */
export interface RouteInfo extends RouteDoc, RouteInput {
  readonly method: HttpMethod;
  /** The full path in the engine's syntax, such as `/admin/shops/:shopId/orders`. */
  readonly path: string;
}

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
export type Routes<
  Prefix extends string = '',
  E extends HttpEngine = HttpEngine,
> = RoutesOf<RequestOf<E>, ResponseOf<E>, Prefix, E>;

/**
 * `Routes`, typed by the engine's request and response objects instead of
 * the engine: what the application and its groups implement.
 */
export interface RoutesOf<
  Req = unknown,
  Res = unknown,
  Prefix extends string = '',
  E extends HttpEngine = HttpEngine<Req, Res>,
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
  intercept(interceptor: InterceptorLike<Req, Res>): this;
  /**
   * Run a module now, to add its services, routes and interceptors. In a
   * group, the module's routes and interceptors go into the group: they
   * take its prefix, its documentation and its interceptors, such as one
   * that puts an admin API's OpenAPI document behind authentication.
   * Everything else the module adds (services, configuration, hooks,
   * exception handlers) is the app's, wherever it is installed.
   */
  install(module: Module<E>): this;
  /**
   * Add a route. `path` uses the engine's syntax, such as `/users/:id`.
   * `options` can declare input schemas (`body`, `query`, `params`), which
   * are checked before the handler runs and type what it reads, and
   * documentation (`summary`, `tags`, `responses`...), which
   * `app.routes()` lists.
   */
  route<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `GET` route, as `route('GET', ...)`. */
  get<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `POST` route, as `route('POST', ...)`. */
  post<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `PUT` route, as `route('PUT', ...)`. */
  put<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `PATCH` route, as `route('PATCH', ...)`. */
  patch<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
    options?: O,
  ): this;
  /** Add a `DELETE` route, as `route('DELETE', ...)`. */
  delete<
    Path extends string,
    const O extends RouteOptions<Req, Res> = RouteOptions<Req, Res>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Req, Res, Prefix, Path, O, R>,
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
    define: (
      group: RoutesOf<Req, Res, JoinPath<Prefix, NoInfer<Path>>, E>,
    ) => void,
  ): this;
  /**
   * Add routes under a path prefix, passing `options` (tags, responses...)
   * on to each of them.
   */
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (
      group: RoutesOf<Req, Res, JoinPath<Prefix, NoInfer<Path>>, E>,
    ) => void,
  ): this;
}

/**
 * `Path` under the prefix `Prefix`, joined as routes are: `/shops/:id`
 * and `orders` give `/shops/:id/orders`.
 */
export type JoinPath<Prefix extends string, Path extends string> = Joined<
  TrimSlashes<Prefix>,
  Path
>;

/** `Text` without trailing slashes, as a group's prefix is used. */
type TrimSlashes<Text extends string> = Text extends `${infer Head}/`
  ? TrimSlashes<Head>
  : Text;

type Joined<Head extends string, Path extends string> = Path extends '' | '/'
  ? Head extends ''
    ? '/'
    : Head
  : Path extends `/${string}`
    ? `${Head}${Path}`
    : `${Head}/${Path}`;

/** The parameters of the path `Path` in a group under `Prefix`. */
export type RouteParams<
  Prefix extends string,
  Path extends string,
> = string extends Prefix | Path ? Params : PathParams<JoinPath<Prefix, Path>>;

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
   * middleware to `app.engine.app`.
   */
  readonly engine: E;
  /** Where the app reports; services get it from the container as `Log`. */
  readonly log: Logger;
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
   * key of the source, such as `'mail'`. Registering a key again with the
   * same schema and section does nothing, so modules that share a setting
   * can each register it; another schema or section throws.
   */
  config<T>(key: ConfigKey<T>): this;
  config<T>(
    key: Key<T>,
    schema: ConfigSchema<T>,
    options?: ConfigOptions,
  ): this;
  /**
   * Name a key that an interceptor gives each request's scope with
   * `call.scope.value`, such as the signed-in user, as the module that adds
   * the interceptor knows it. `start` then counts the key as provided by
   * every request scope: an alias to it isn't reported as pointing at
   * nothing, and with `ApplicationOptions.checks.scoped` the scoped
   * services that need it are checked with a stand-in for it. The engine's
   * request and response keys are always counted. Declaring a key twice is
   * harmless.
   */
  declareScopeValue(key: Key): this;
  /**
   * Run `hook` as the app starts: once the configuration is read, the
   * container validated and the routes handed to the engine, before the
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
  onStop(hook: LifecycleHook): this;
  /**
   * Run `hook` once each request is answered, unmatched ones included, with
   * the status sent and the error thrown, if any. Unlike an interceptor, it
   * sees the response the exception handlers made. It runs before the
   * request's scope is disposed, in the order added; an error it throws
   * goes to the engine.
   */
  onResponse(hook: ResponseHook<RequestOf<E>, ResponseOf<E>>): this;
  /**
   * Answer errors of class `type` (and its subclasses) with `handler`. The
   * most specific class registered wins. An `HttpError` goes only to a
   * handler for `HttpError` or a subclass, never to one for a base class
   * such as `Error`. Registering `HttpError` replaces the Problem Details
   * response, the 404 included; the errors its handler returns nothing for
   * keep their Problem Details, and a plain value it returns is sent with
   * the error's status.
   */
  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, RequestOf<E>, ResponseOf<E>>,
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
 * Write a `Module` to use it on any engine, or one for an engine, such as
 * `Module<ExpressEngine>` (`ExpressModule`), to use its request and
 * response types and the engine itself (`app.engine`).
 */
export type Module<E extends HttpEngine = HttpEngine> = (
  app: ApplicationSetup<E>,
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
   * it under the `Log` key. Defaults to `consoleLogger()`,
   * which writes `debug` and above to `console`, in tests too; pass
   * `testLogger()` (@kiotajs/testing) to record what a test logs.
   */
  readonly log?: Logger;
  /**
   * Extra checks, off by default, that catch mistakes the types can't:
   * turn them on in tests, and `responses` in production too.
   */
  readonly checks?: ApplicationChecks;
}

/** `ApplicationOptions.checks`. */
export interface ApplicationChecks {
  /**
   * Also check the scoped services as the app starts: build each once, in
   * a throwaway scope disposed right after, with a stand-in for the
   * engine's request and response and for each `declareScopeValue` key.
   * A service that uses a stand-in while it is built (reads the request,
   * say) is skipped, since only a real request can build it. Off by
   * default, since building a scoped service may have side effects, such
   * as opening a connection.
   */
  readonly scoped?: boolean;
  /**
   * Check what each route sends against the schema its `responses` give
   * for the status: `'warn'` logs a mismatch to `log` and sends the body
   * anyway; `'throw'` fails the request with `ResponseValidationError`, as
   * if the handler had thrown it (a 500 unless an exception handler maps
   * it). The body is checked as the client gets it, in its JSON form, so a
   * `Date` is checked as its ISO string. A body that passes is sent as the
   * schema returns it, so fields a `z.object` doesn't list are dropped and
   * can't leak. `'strip'` only drops those fields, by the schema's JSON
   * Schema, without checking: the cheap leak guard for production.
   * Defaults to `'off'`; use `'throw'` in tests and `'strip'` in
   * production, such as
   * `process.env.NODE_ENV === 'test' ? 'throw' : 'strip'`.
   */
  readonly responses?: ResponseValidation;
}
