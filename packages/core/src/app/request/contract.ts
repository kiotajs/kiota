import type { PathSegment } from '../../http/path.js';
import type { HttpMethod } from '../../http/request.js';
import type { Schema, StandardSchema } from '../../http/schema.js';

/**
 * The schemas a route declares for its input. The app checks each one
 * before the handler runs (after the interceptors), answering `400` with
 * Problem Details when it fails, and the handler gets what they returned
 * as `call.input`. Tools such as `@kiotajs/openapi` read them from
 * `app.routes()` to describe the route.
 */
export interface RouteInputSchemas {
  /** The request body's schema. */
  readonly body?: Schema<unknown>;
  /** The query string's schema: an object with a string for each key given once, and an array of strings for a key given more than once. */
  readonly query?: Schema<unknown>;
  /** The path parameters' schema: an object of strings, such as `{ id: '7' }`. */
  readonly params?: Schema<unknown>;
}

/**
 * One response a route can send: its body's schema, or an object with a
 * description, a schema, a content type and headers. What the handler
 * returns must fit the schema, at compile time and at run time, and is sent
 * as the schema returns it (see `ApplicationOptions.onResponseMismatch`).
 */
export type ResponseSpec =
  | StandardSchema
  | {
      readonly description?: string;
      readonly schema?: StandardSchema;
      /**
       * The type the body is sent with, unless the handler sets one.
       * Defaults to `text/plain` for a string and `application/json` for
       * other values, or `application/problem+json` for an error status.
       */
      readonly contentType?: string;
      readonly headers?: Readonly<
        Record<
          string,
          { readonly description?: string; readonly schema?: StandardSchema }
        >
      >;
    };

/** The responses a route sends, by status, such as `{ 201: Order, 404: { description: 'No such cart' } }`. */
export interface RouteResponses {
  readonly [status: number]: ResponseSpec;
  /** Any other status. */
  readonly default?: ResponseSpec;
}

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

/**
 * A route, as `app.routes()` lists it and `call.route` gives it to what runs
 * around it: its method, its path, its schemas and its documentation. Those
 * of its groups are merged in. Its handler and interceptors are not listed.
 */
export interface RouteInfo extends RouteInputSchemas {
  readonly method: HttpMethod;
  /** The full path, group prefixes included, such as `/admin/shops/:shopId/orders`. */
  readonly path: string;
  /** The path's segments, for tools that write it in another syntax. */
  readonly segments: readonly PathSegment[];
  readonly responses?: RouteResponses;
  /** The route's documentation; empty when it has none. */
  readonly docs: RouteDoc;
}

/**
 * What a schema returns once it accepts a value: `User` for a
 * `StandardSchema<User>`, or what a function schema resolves to.
 */
export type SchemaOutput<S> =
  S extends StandardSchema<infer T>
    ? T
    : S extends (value: never) => infer R
      ? Awaited<R>
      : never;

/** What the input schemas `options` declares return: the handler's `call.input`. */
export type InputOf<O extends RouteInputSchemas> = {
  readonly [
    K in keyof O as K extends keyof RouteInputSchemas
      ? undefined extends O[K]
        ? never
        : K
      : never
  ]: SchemaOutput<O[K]>;
};
