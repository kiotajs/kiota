/*
 * Says, as a type, where a body doesn't fit what a schema accepts, for the
 * error of a handler that returns the wrong one: `"cart.total: is missing"`.
 * It only words the error. Whether there is one is decided by assignability
 * (see `CheckReturn`), so what this can't follow only costs a vaguer message.
 */

/** Where `Json`, a body as JSON sends it, doesn't fit `Input`: a line for each place. */
export type BodyProblem<Json, Input> = [Misfit<Json, Input, '', []>] extends [
  never,
]
  ? 'the body does not fit the schema'
  : Misfit<Json, Input, '', []>;

/** How deep the message looks, so that a type that holds itself ends. */
type MaxDepth = 8;

/** The misfits of `J`, each member of a union apart, at `Path`; `never` for none. */
type Misfit<J, I, Path extends string, Depth extends 0[]> = [J] extends [I]
  ? never
  : unknown extends J
    ? `${At<Path>}: is unknown`
    : Depth['length'] extends MaxDepth
      ? `${At<Path>}: does not fit`
      : J extends I
        ? never
        : J extends readonly (infer Item)[]
          ? [Lists<I>] extends [never]
            ? `${At<Path>}: can't be an array`
            : Lists<I> extends readonly (infer Allowed)[]
              ? Misfit<Item, Allowed, `${Path}[]`, [...Depth, 0]>
              : never
          : J extends object
            ? [Objects<I>] extends [never]
              ? `${At<Path>}: can't be an object`
              : IsUnion<Objects<I>> extends true
                ? `${At<Path>}: fits none of the objects the schema takes`
                : FieldMisfit<J, Objects<I>, Path, [...Depth, 0]>
            : `${At<Path>}: can't be ${Kind<J>}`;

/** The misfits of the fields of the object `J`. */
type FieldMisfit<
  J,
  I,
  Path extends string,
  Depth extends 0[],
> = string extends keyof I
  ? Misfit<J[keyof J], I[keyof I], `${Path}[key]`, Depth>
  : {
      [K in keyof I & string]-?: K extends keyof J
        ? unknown extends J[K]
          ? Misfit<J[K], I[K], Field<Path, K>, Depth>
          : undefined extends J[K]
            ? undefined extends I[K]
              ? Misfit<Exclude<J[K], undefined>, I[K], Field<Path, K>, Depth>
              : `${Field<Path, K>}: may be missing`
            : Misfit<J[K], I[K], Field<Path, K>, Depth>
        : undefined extends I[K]
          ? never
          : `${Field<Path, K>}: is missing`;
    }[keyof I & string];

type Lists<I> = Extract<I, readonly unknown[]>;
type Objects<I> = Exclude<Extract<I, object>, readonly unknown[]>;

type At<Path extends string> = Path extends '' ? 'the body' : Path;
type Field<Path extends string, K extends string> = Path extends ''
  ? K
  : `${Path}.${K}`;

/** What a primitive JSON value is called: a literal by its value. */
type Kind<T> = T extends string
  ? string extends T
    ? 'a string'
    : `'${T}'`
  : T extends number
    ? number extends T
      ? 'a number'
      : `${T}`
    : T extends boolean | null
      ? `${T}`
      : 'this';

type IsUnion<T, All = T> = [T] extends [never]
  ? false
  : T extends unknown
    ? [All] extends [T]
      ? false
      : true
    : never;
