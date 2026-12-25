import type { EngineOptionsOf, HttpEngine } from '../engine.js';
import type {
  RouteContract,
  RouteInputSchemas,
  RouteResponses,
} from '../request/contract.js';
import type { InterceptorLike } from '../request/handlers.js';

/** One security requirement: scheme names, each with the scopes it needs (`[]` for none). */
export type SecurityRequirement = Readonly<Record<string, readonly string[]>>;

/**
 * What a route says about itself, its `docs` option, for documentation such
 * as an OpenAPI document. kiota keeps it, merged with the route's groups,
 * and returns it from `app.routes()`; it changes nothing about how the
 * route runs.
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
   * Anything else for tools to read, such as OpenAPI `x-` fields. Group
   * and route entries are merged, the route's winning.
   */
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** What a group's `docs` can say for all of its routes. */
export type GroupDoc = Pick<
  RouteDoc,
  'tags' | 'deprecated' | 'hidden' | 'security' | 'extensions'
>;

/**
 * What a group passes on to each of its routes: `responses` (merged, the
 * route's winning), and in `docs`, tags (added before the route's own),
 * `deprecated`, `hidden` and `security` (unless the route sets them) and
 * extensions (merged, the route's winning).
 */
export interface GroupOptions {
  readonly responses?: RouteResponses;
  /** Documentation only: nothing here changes how a request is handled. */
  readonly docs?: GroupDoc;
}

/**
 * Options for one route, the last argument of `route`, `get` and the rest.
 * Each changes how a request is handled, except those under `docs`, which
 * never do. An unknown one is refused.
 */
export interface RouteOptions<
  E extends HttpEngine = HttpEngine,
> extends RouteInputSchemas {
  /**
   * Interceptors for this route only. They run inside the app's and its
   * groups' interceptors, first listed outermost.
   */
  readonly interceptors?: readonly InterceptorLike<E>[];
  /**
   * The responses the route sends, by status. What the handler returns must
   * fit them, and is checked at run time (see `ApplicationOptions.onResponseMismatch`).
   */
  readonly responses?: RouteResponses;
  /**
   * Documentation only, such as `{ summary: 'Create a user' }`: nothing here
   * changes how a request is handled. `security` describes what
   * `interceptors` do; it protects nothing.
   */
  readonly docs?: RouteDoc;
  /**
   * Settings only the app's engine knows, such as
   * `{ config: { rateLimit: { max: 5 } } }` for Fastify's plugins on a
   * `FastifyEngine`. An engine refuses one it doesn't know.
   */
  readonly engine?: EngineOptionsOf<E>;
}

/**
 * A route as `app.routes()` lists it: its method, its full path (group
 * prefixes included), its schemas and its documentation, merged with its
 * groups'. Its handler and interceptors are not listed.
 */
export interface RouteInfo extends RouteContract {
  /** The route's documentation; empty when it has none. */
  readonly docs: RouteDoc;
}
