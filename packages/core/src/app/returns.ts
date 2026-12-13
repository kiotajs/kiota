import type { HttpError, Reply, responded } from './http.js';

/*
 * Types that check what a route's handler returns against the schemas its
 * `responses` document, at compile time: the type side of
 * `ApplicationOptions.validateResponses`, which checks at run time.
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

/** A body sent with `status` that doesn't fit its schema, or `never`. */
type BodyMismatch<Responses, Status, Body> = Body extends Unchecked
  ? never
  : // Typed only as `object`: as unknown as `unknown` is.
    object extends Body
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
                readonly extra: ExtraFields<
                  JsonOf<Body>,
                  SchemaInput<DocSchema<Responses[Status]>>
                >;
                /** Whether the fields in `extra` are the only problem. */
                readonly fits: [JsonOf<Body>] extends [
                  SchemaInput<DocSchema<Responses[Status]>>,
                ]
                  ? true
                  : false;
                readonly expected: SchemaInput<DocSchema<Responses[Status]>>;
                readonly returned: JsonOf<Body>;
              }
      : never;

/**
 * The property the check's error names for mismatch `M`. A body whose only
 * problem is fields its schema doesn't list (strict mode) names them in
 * it, so the error stays readable when TypeScript cuts the types short.
 */
type MismatchKey<M> = M extends {
  readonly status: infer S extends number | string;
  readonly fits: true;
  readonly extra: infer E extends string | number;
}
  ? [E] extends [never]
    ? never
    : `kiota: the ${S} response has ${IsUnion<E> extends true
        ? 'fields'
        : 'a field'} its schema doesn't list: ${Join<E>}`
  : 'kiota: the handler returns a body its responses do not document';

type IsUnion<U, All = U> = U extends unknown
  ? [All] extends [U]
    ? false
    : true
  : never;

type LastOf<U> = (U extends unknown ? (f: () => U) => void : never) extends (
  f: infer F,
) => void
  ? F extends () => infer L
    ? L
    : never
  : never;

/** The members of `U`, a union of field paths, joined with commas. */
type Join<U, Done extends string = ''> = [U] extends [never]
  ? Done
  : LastOf<U> extends infer L extends string | number
    ? Join<Exclude<U, L>, Done extends '' ? `${L}` : `${L}, ${Done}`>
    : Done;

/**
 * Type-only settings for the whole program, set by declaration merging:
 *
 * ```ts
 * declare module '@kiotajs/core' {
 *   interface Register {
 *     strictReturns: true;
 *   }
 * }
 * ```
 *
 * `strictReturns: true` makes the compile-time check of handler returns
 * also fail a body with a field its schema doesn't list, as a strict
 * schema (`z.strictObject`) would at run time.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface Register {}

type Strict = Register extends { readonly strictReturns: true } ? true : false;

/** `true` when `Json` fits `Input`, and has no extra field in strict mode. */
type Fits<Json, Input> = [Json] extends [Input]
  ? Strict extends true
    ? [ExtraFields<Json, Input>] extends [never]
      ? true
      : false
    : true
  : false;

/**
 * The paths of fields `Json` has that `Input` doesn't list, such as
 * `'note'` or `'items.sku'`, or `never`. A schema that accepts any key
 * (a record, `z.looseObject`, `unknown`) lists every field.
 */
export type ExtraFields<Json, Input> = unknown extends Input
  ? never
  : unknown extends Json
    ? never
    : Json extends readonly unknown[]
      ? Input extends readonly unknown[]
        ? ExtraFields<Json[number], Input[number]>
        : never
      : Json extends object
        ? Input extends readonly unknown[]
          ? never
          : {
              [K in keyof Json & (string | number)]: [
                Exclude<Json[K], undefined>,
              ] extends [never]
                ? never
                : K extends KeysOf<Input>
                  ? NestedExtra<K, Json[K], FieldOf<Input, K>>
                  : `${K}`;
            }[keyof Json & (string | number)]
        : never;

type NestedExtra<K extends string | number, Json, Input> =
  ExtraFields<Json, Input> extends infer P extends string | number
    ? `${K}.${P}`
    : never;

/** Every key a member of `Input` lists. */
type KeysOf<Input> = Input extends object ? keyof Input : never;

/** What the members of `Input` that list `K` accept for it. */
type FieldOf<Input, K> = Input extends object
  ? K extends keyof Input
    ? Input[K]
    : never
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
 * JSON (a `Date` as its ISO string). A status the route doesn't document
 * with a schema, a status that is only a `number`, and a handler typed to
 * return `unknown` are not checked.
 */
export type CheckReturn<O, R> = unknown extends R
  ? unknown
  : [ReturnMismatch<ResponsesOf<O>, Awaited<R>>] extends [never]
    ? unknown
    : // One property for each mismatch, named for it (see `MismatchKey`).
      // Written out rather than aliased, so the error shows the name.
      {
        readonly [
          X in ReturnMismatch<ResponsesOf<O>, Awaited<R>> as MismatchKey<X>
        ]: X;
      };
