import type { HttpError, Reply, responded } from './http.js';

/*
 * Types that check what a route's handler returns against the schemas its
 * `responses` document, at compile time: the type side of
 * `ApplicationOptions.validateResponses`, which checks at run time.
 */

/**
 * `T` as `JSON.stringify` sends it, which is what a response schema is
 * checked against: a `Date` (or anything with `toJSON`) becomes what its
 * `toJSON` returns, functions and `undefined` properties are left out.
 */
export type JsonOf<T> = T extends { toJSON(): infer J }
  ? JsonOf<J>
  : T extends string | number | boolean | null
    ? T
    : T extends readonly (infer U)[]
      ? JsonOf<U>[]
      : T extends object
        ? JsonObject<T>
        : never;

type Fn = (...args: never[]) => unknown;

type JsonObject<T> = Simplify<
  {
    [
      K in keyof T as K extends string
        ? T[K] extends Fn
          ? never
          : undefined extends T[K]
            ? never
            : K
        : never
    ]: JsonOf<T[K]>;
  } & {
    [
      K in keyof T as K extends string
        ? T[K] extends Fn
          ? never
          : undefined extends T[K]
            ? K
            : never
        : never
    ]?: JsonOf<Exclude<T[K], undefined>>;
  }
>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The schema a documented response gives, or `never` for none. */
type DocSchema<D> = D extends { readonly '~standard': unknown }
  ? D
  : D extends { readonly schema: infer S }
    ? S extends { readonly '~standard': unknown }
      ? S
      : never
    : never;

/** What a schema accepts, or `unknown` when it doesn't say. */
type SchemaInput<S> = S extends {
  readonly '~standard': { readonly types?: infer T };
}
  ? NonNullable<T> extends { readonly input: infer I }
    ? I
    : unknown
  : unknown;

/** The `responses` that route options `O` document. */
type ResponsesOf<O> = O extends { readonly responses: infer R } ? R : object;

/** A body sent with `status` that doesn't fit its schema, or `never`. */
type BodyMismatch<Responses, Status, Body> = Body extends Unchecked
  ? never
  : Status extends keyof Responses
    ? [DocSchema<Responses[Status]>] extends [never]
      ? never
      : unknown extends SchemaInput<DocSchema<Responses[Status]>>
        ? never
        : [JsonOf<Body>] extends [SchemaInput<DocSchema<Responses[Status]>>]
          ? never
          : {
              readonly status: Status;
              readonly expected: SchemaInput<DocSchema<Responses[Status]>>;
              readonly returned: JsonOf<Body>;
            }
    : never;

/** A body sent as it is, which the run-time check skips too. */
type Unchecked =
  | ArrayBufferLike
  | ArrayBufferView
  | { readonly pipe: Fn }
  | { readonly getReader: Fn };

/** One thing a handler may return, checked; `never` when it fits. */
type ReturnMismatch<Responses, X> = X extends
  undefined | typeof responded | HttpError
  ? never
  : X extends Reply<infer S, infer B>
    ? number extends S
      ? never
      : S extends number
        ? BodyMismatch<Responses, S, B>
        : BodyMismatch<Responses, 200, B>
    : BodyMismatch<Responses, 200, X>;

/**
 * `unknown` when what a handler returns (`R`) fits the schemas its route
 * options (`O`) document, or a type naming the mismatch, which the
 * handler then fails to match. A plain value is checked against the `200`
 * schema and `reply(status, body)` against its status's schema, both as
 * JSON (a `Date` as its ISO string). A status the route doesn't document
 * with a schema, a status that is only a `number`, and a handler typed to
 * return `unknown` are not checked.
 */
export type CheckReturn<O, R> = unknown extends R
  ? unknown
  : [ReturnMismatch<ResponsesOf<O>, Awaited<R>>] extends [never]
    ? unknown
    : {
        readonly 'kiota: the handler returns a body its responses do not document': ReturnMismatch<
          ResponsesOf<O>,
          Awaited<R>
        >;
      };
