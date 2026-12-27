import type { HttpError } from '../../http/problem.js';
import type { Reply, respondsItself } from '../../http/reply.js';
import type { BodyProblem } from './body-problem.js';

/*
 * Types that check what a route's handler returns against the schemas its
 * `responses` document, at compile time: the type side of
 * the run-time check (`ResponseChecker`).
 */

/**
 * `T` as `JSON.stringify` sends it, which is what a response schema is
 * checked against: a `Date` (or anything with `toJSON`) becomes what its
 * `toJSON` returns, functions and `undefined` properties are left out, and
 * in an array (or tuple) they become `null`. `any` and `unknown` stay as
 * they are.
 */
export type JsonOf<T> = unknown extends T
  ? T
  : T extends { toJSON(...args: never[]): infer J }
    ? JsonOf<J>
    : T extends string | number | boolean | null
      ? T
      : T extends readonly unknown[]
        ? { -readonly [I in keyof T]: JsonItem<T[I]> }
        : T extends object
          ? JsonObject<T>
          : never;

type Fn = (...args: never[]) => unknown;

/** An array item as JSON sends it: `null` for what an object leaves out. */
type JsonItem<T> = unknown extends T
  ? T
  : T extends undefined | Fn | symbol
    ? null
    : JsonOf<T>;

/** A property `JSON.stringify` may leave out: one that can be `undefined`. */
type MaybeLeftOut<V> = unknown extends V
  ? false
  : undefined extends V
    ? true
    : false;

type JsonObject<T> = Simplify<
  {
    [
      K in keyof T as K extends string | number
        ? T[K] extends Fn
          ? never
          : MaybeLeftOut<T[K]> extends true
            ? never
            : K
        : never
    ]: JsonOf<T[K]>;
  } & {
    [
      K in keyof T as K extends string | number
        ? T[K] extends Fn
          ? never
          : MaybeLeftOut<T[K]> extends true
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

/** `true` for a type that says nothing of its fields: `object` or `{}`. */
type IsOpaque<Body> = object extends Body
  ? [keyof Body] extends [never]
    ? true
    : false
  : false;

/** A body sent with `status` that doesn't fit its schema, or `never`. */
type BodyMismatch<Responses, Status, Body> = Body extends Unchecked
  ? never
  : // As unknown as `unknown` is.
    IsOpaque<Body> extends true
    ? never
    : Status extends keyof Responses
      ? [DocSchema<Responses[Status]>] extends [never]
        ? never
        : unknown extends SchemaInput<DocSchema<Responses[Status]>>
          ? never
          : Fits<
                JsonOf<Body>,
                SchemaInput<DocSchema<Responses[Status]>>
              > extends true
            ? never
            : {
                readonly status: Status;
                readonly problem: BodyProblem<
                  JsonOf<Body>,
                  SchemaInput<DocSchema<Responses[Status]>>
                >;
              }
      : // Nothing to send, so nothing to document.
        undefined extends Body
        ? never
        : UndocumentedSuccess<Status, SuccessOf<Responses>>;

/** The success statuses that `Responses` document. */
type SuccessOf<Responses> = {
  [K in keyof Responses]: `${K & number}` extends `2${string}` ? K : never;
}[keyof Responses];

/**
 * A success the route doesn't document, though it documents others
 * (`Documented`): most often a plain value, a `200`, for a `201`.
 */
type UndocumentedSuccess<Status, Documented> = [Documented] extends [never]
  ? never
  : `${Status & number}` extends `2${string}`
    ? {
        readonly status: Status;
        readonly problem: `the route documents ${Documented & number}, not ${Status & number}: return reply(${Documented & number}${Documented extends 204 | 205 ? '' : ', body'})`;
      }
    : never;

/** `true` when `Json` fits `Input`. */
type Fits<Json, Input> = [Json] extends [Input] ? true : false;

/** A body sent as it is, which the run-time check skips too. */
type Unchecked =
  | ArrayBufferLike
  | ArrayBufferView
  | Blob
  | { readonly pipe: Fn }
  | { readonly getReader: Fn };

/** One thing a handler may return, checked; `never` when it fits. */
type ReturnMismatch<Responses, X> = X extends
  undefined | typeof respondsItself | HttpError
  ? never
  : X extends Reply<infer S, infer B>
    ? number extends S
      ? never
      : ReplyMismatch<Responses, S extends number ? S : 200, B>
    : BodyMismatch<Responses, 200, X>;

/**
 * A body of `reply(status, body)` that fits none of the statuses it may be
 * sent with, or `never`. With a union of statuses, such as
 * `reply(found ? 200 : 404, found ? order : problem)`, the types don't
 * say which body goes with which status, so each body need only fit one.
 */
type ReplyMismatch<Responses, S, B> = B extends unknown
  ? [FitsSome<Responses, S, B>] extends [never]
    ? BodyMismatch<Responses, S, B>
    : never
  : never;

/** `true` when `Body` fits the schema of at least one status in `S`. */
type FitsSome<Responses, S, Body> = S extends unknown
  ? [BodyMismatch<Responses, S, Body>] extends [never]
    ? true
    : never
  : never;

/**
 * `unknown` when what a handler returns (`R`) fits the schemas its route
 * options (`O`) document, or a type naming the mismatch, which the
 * handler then fails to match. A plain value is checked against the `200`
 * schema and `reply(status, body)` against its status's schema, both as
 * JSON (a `Date` as its ISO string). A body sent with a success status the
 * route doesn't document, though it documents another, is a mismatch too.
 * Any other status it doesn't document with a schema, a status that is only
 * a `number`, and a handler typed to return `unknown` are not checked.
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
