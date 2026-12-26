import type {
  RouteDoc,
  RouteInputSchemas,
  RouteResponses,
} from '../request/contract.js';
import type { InterceptorLike } from '../request/handlers.js';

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
 * Options for one route, which `route`, `get` and the rest take before its
 * handler. Each changes how a request is handled, except those under `docs`, which
 * never do. An unknown one is refused.
 */
export interface RouteOptions extends RouteInputSchemas {
  /**
   * Interceptors for this route only. They run inside the app's and its
   * groups' interceptors, first listed outermost.
   */
  readonly interceptors?: readonly InterceptorLike[];
  /**
   * The largest request body the route reads, such as `'10mb'` for uploads,
   * in place of the app's (see `ApplicationOptions.bodyLimit`).
   */
  readonly bodyLimit?: number | string;
  /**
   * The responses the route sends, by status. What the handler returns must fit
   * them, and is checked at run time (see
   * `ApplicationOptions.onResponseMismatch`).
   */
  readonly responses?: RouteResponses;
  /**
   * Documentation only, such as `{ summary: 'Create a user' }`: nothing here
   * changes how a request is handled. `security` describes what
   * `interceptors` do; it protects nothing.
   */
  readonly docs?: RouteDoc;
}
