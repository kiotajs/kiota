import type { AbstractConstructor, Key } from '../../di/index.js';
import type { JoinPath, RouteParams } from '../../http/params.js';
import type { ProblemOptions } from '../../http/problem.js';
import type { HttpMethod } from '../../http/request.js';
import type { InputOf, RouteInputSchemas } from '../request/contract.js';
import type {
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
} from '../request/handlers.js';
import type { CheckReturn } from './check-return.js';
import type { Module } from './module.js';
import type { GroupOptions, RouteOptions } from './route.js';

/**
 * What a route takes as its handler: a `HandlerLike` whose call has the
 * parameters of the route's prefix and path and the input its options `O`
 * give schemas for, and whose return `R` must fit the schemas in their
 * `responses` (see `CheckReturn`).
 */
export type RouteHandler<
  Prefix extends string,
  Path extends string,
  O extends RouteInputSchemas,
  R,
> = HandlerLike<
  {
    readonly params: RouteParams<Prefix, Path>;
    readonly input: InputOf<O>;
  },
  R
> &
  CheckReturn<O, NoInfer<R>>;

/** The options of a route given none: an object that says nothing. */
type NoOptions = object;

/** Adds a route with one method to a group under `Prefix`, and returns the group, `Group`. */
export interface AddRoute<Prefix extends string, Group> {
  <Path extends string, R>(
    path: Path,
    handler: RouteHandler<Prefix, Path, NoOptions, R>,
  ): Group;
  <Path extends string, const O extends RouteOptions, R>(
    path: Path,
    options: O,
    handler: RouteHandler<Prefix, Path, O, R>,
  ): Group;
}

/**
 * Adds routes and interceptors: the application itself, or one of its
 * groups. `Prefix` is the group's path prefix, whose parameters its routes'
 * handlers see too.
 *
 * Type a function that adds a group's routes from a file of its own with
 * the group's prefix, `RouteGroup<'/admin'>`, or with a pattern, such as
 * ``RouteGroup<`${string}/:shopId`>``, to fit any prefix that ends that way.
 */
export interface RouteGroup<Prefix extends string = ''> {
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
  intercept(interceptor: InterceptorLike): this;
  /**
   * Name a key that an interceptor gives each request's scope with
   * `call.scope.value`, such as the signed-in user. Declare it where the
   * interceptor is added: `start` then counts the key as provided for the
   * routes here (in a group, the group's and those of the groups in it), so
   * their handlers and interceptors, and the scoped services these name, can
   * need it. It refuses a route elsewhere that does, which would fail on
   * each request. The engine's request and response keys are always
   * counted. Declaring a key twice is harmless.
   */
  declareScopeValue(key: Key): this;
  /**
   * Run a module now, to add its services, routes and interceptors. In a
   * group, the module's routes, interceptors and exception handlers go
   * into the group: they take its prefix, its documentation and its
   * interceptors, such as one that puts an admin API's OpenAPI document
   * behind authentication; the scope values it declares are the group's too.
   * Everything else the module adds (services,
   * configuration, hooks) is the app's, wherever it is installed.
   */
  install(module: Module): this;
  /**
   * Add a route. `path` is made of literal segments, `:name` parameters and
   * a last `*name` wildcard, such as `/users/:id` or `/files/*path`, on
   * every engine; case and one trailing slash are ignored.
   * `options` can declare input schemas (`body`, `query`, `params`), which
   * are checked before the handler runs and type what it reads, the
   * `responses` it sends, and documentation (`docs`), which `app.routes()`
   * lists.
   */
  route<Path extends string, R>(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<Prefix, Path, NoOptions, R>,
  ): this;
  route<Path extends string, const O extends RouteOptions, R>(
    method: HttpMethod,
    path: Path,
    options: O,
    handler: RouteHandler<Prefix, Path, O, R>,
  ): this;
  /** Add a `GET` route: `get(path, handler)` or `get(path, options, handler)`, as `route('GET', ...)`. */
  readonly get: AddRoute<Prefix, this>;
  /** Add a `POST` route: `post(path, handler)` or `post(path, options, handler)`, as `route('POST', ...)`. */
  readonly post: AddRoute<Prefix, this>;
  /** Add a `PUT` route: `put(path, handler)` or `put(path, options, handler)`, as `route('PUT', ...)`. */
  readonly put: AddRoute<Prefix, this>;
  /** Add a `PATCH` route: `patch(path, handler)` or `patch(path, options, handler)`, as `route('PATCH', ...)`. */
  readonly patch: AddRoute<Prefix, this>;
  /** Add a `DELETE` route: `delete(path, handler)` or `delete(path, options, handler)`, as `route('DELETE', ...)`. */
  readonly delete: AddRoute<Prefix, this>;
  /**
   * Add routes under a path prefix, such as `/api`, with interceptors of
   * their own: `define` receives the group. Groups nest. A helper that
   * adds a group's routes from another file can be typed with the prefix,
   * `RouteGroup<'/shops/:shopId'>`, so its handlers see the prefix's
   * parameters; or with a pattern, such as
   * `` RouteGroup<`${string}/:shopId`> ``, to fit any prefix that ends that
   * way.
   */
  group<Path extends string>(
    prefix: Path,
    define: (group: RouteGroup<JoinPath<Prefix, NoInfer<Path>>>) => void,
  ): this;
  /**
   * Add routes under a path prefix, passing `options` (`responses`, `docs`)
   * on to each of them.
   */
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (group: RouteGroup<JoinPath<Prefix, NoInfer<Path>>>) => void,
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
    handler: ExceptionHandler<Err>,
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
