/*
 * The path parameters a route path declares, worked out from its text at
 * compile time, so `params.id` is a `string` on `/users/:id`: the syntax of
 * path.ts, for types.
 */

/** The parameters of every route: names to values. */
export type Params = Readonly<Record<string, string>>;

/** The names of the parameters in `Path`, a segment at a time. */
type Names<Path extends string> = Path extends `${infer Segment}/${infer Rest}`
  ? NameOf<Segment> | Names<Rest>
  : NameOf<Path>;

type NameOf<Segment extends string> = Segment extends
  `:${infer Name}` | `*${infer Name}`
  ? Name
  : never;

/**
 * The path parameters of the route path `Path`, such as
 * `{ readonly id: string }` for `/users/:id`. A path whose text isn't known
 * at compile time gives `Params`.
 */
export type PathParams<Path extends string> = string extends Path
  ? Params
  : { readonly [Name in Names<Path>]: string };
