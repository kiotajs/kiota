import type { HttpMethod } from '../../engine/contract.js';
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

/** What a route promises: where it answers, what it takes and what it sends. */
export interface RouteContract extends RouteInputSchemas {
  readonly method: HttpMethod;
  /** The full path, such as `/admin/shops/:shopId/orders`. */
  readonly path: string;
  readonly responses?: RouteResponses;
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
