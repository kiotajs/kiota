/*
 * The path parameters a route path declares, worked out from its text at
 * compile time, so `params.id` is a `string` on `/users/:id`.
 */

/** The parameters of every route: names to values. */
export type Params = Readonly<Record<string, string>>;

/**
 * Characters that end a parameter name: every ASCII character but letters,
 * digits, `_` and `$`, as for an identifier. Other characters are taken to
 * be part of the name.
 */
type NameEnd =
  | ' '
  | '!'
  | '"'
  | '#'
  | '%'
  | '&'
  | "'"
  | '('
  | ')'
  | '*'
  | '+'
  | ','
  | '-'
  | '.'
  | '/'
  | ':'
  | ';'
  | '<'
  | '='
  | '>'
  | '?'
  | '@'
  | '['
  | '\\'
  | ']'
  | '^'
  | '`'
  | '{'
  | '|'
  | '}'
  | '~';

/** The name after `:` or `*`, quoted (`:"user-id"`) or not, and what follows it. */
type ReadParam<Text extends string> =
  Text extends `"${infer Name}"${infer After}` ? [Name, After] : ReadName<Text>;

/** The name at the start of `Text`, and what follows it. */
type ReadName<
  Text extends string,
  Name extends string = '',
> = Text extends `${infer Char}${infer Rest}`
  ? Char extends NameEnd
    ? [Name, Text]
    : ReadName<Rest, `${Name}${Char}`>
  : [Name, ''];

/**
 * Walks `Text` a character at a time: `:name` and `*name` are parameters,
 * required outside braces and optional inside them (`{/:id}`), and a name
 * can be quoted (`:"user-id"`); `\` escapes the next character.
 */
type Scan<
  Text extends string,
  Depth extends readonly unknown[] = [],
  Required extends string = never,
  Optional extends string = never,
> = Text extends `${infer Char}${infer Rest}`
  ? Char extends '{'
    ? Scan<Rest, [...Depth, unknown], Required, Optional>
    : Char extends '}'
      ? Scan<
          Rest,
          Depth extends readonly [unknown, ...infer Outer] ? Outer : [],
          Required,
          Optional
        >
      : Char extends '\\'
        ? Scan<
            Rest extends `${string}${infer After}` ? After : '',
            Depth,
            Required,
            Optional
          >
        : Char extends ':' | '*'
          ? ReadParam<Rest> extends [
              infer Name extends string,
              infer After extends string,
            ]
            ? Name extends ''
              ? Scan<After, Depth, Required, Optional>
              : Depth extends []
                ? Scan<After, Depth, Required | Name, Optional>
                : Scan<After, Depth, Required, Optional | Name>
            : never
          : Scan<Rest, Depth, Required, Optional>
  : [Required, Optional];

type Build<Names> = Names extends [
  infer Required extends string,
  infer Optional extends string,
]
  ? { readonly [K in Required]: string } & {
      readonly [K in Exclude<Optional, Required>]?: string;
    }
  : never;

type Flatten<T> = { [K in keyof T]: T[K] } & {};

/**
 * The path parameters of the route path `Path`, such as
 * `{ readonly id: string }` for `/users/:id`. A parameter inside braces,
 * such as `id` in `/users{/:id}`, is optional. A path whose text isn't
 * known at compile time gives `Params`.
 */
export type PathParams<Path extends string> = string extends Path
  ? Params
  : AsParams<Flatten<Build<Scan<Path>>>>;

/** `T`, which is always `Params`-shaped, in a form TypeScript sees is. */
type AsParams<T> = T extends Params ? T : Params;
