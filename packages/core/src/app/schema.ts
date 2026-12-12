import { HttpError } from './http.js';

/** One problem a schema found, as Standard Schema reports it. */
export interface SchemaIssue {
  readonly message: string;
  /** Where the problem is: keys, or path segments that hold a key. */
  readonly path?:
    readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

/** What a Standard Schema's `validate` returns. */
export type SchemaResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: readonly SchemaIssue[] };

/**
 * A schema in the Standard Schema format (https://standardschema.dev),
 * which Zod, Valibot, ArkType and others implement, so any of them works
 * wherever kiota takes a `Schema` without kiota depending on one.
 */
export interface StandardSchema<T = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => SchemaResult<T> | Promise<SchemaResult<T>>;
    readonly types?:
      { readonly input: unknown; readonly output: T } | undefined;
  };
}

/**
 * How a value is checked, by `call.receive`, `call.param`, `app.config` and
 * `readConfig`: a Standard Schema, or a function (sync or async) that
 * returns the typed value and throws when the value is invalid.
 */
export type Schema<T> =
  StandardSchema<T> | ((value: unknown) => T | Promise<T>);

/**
 * One problem a schema found: an invalid field in the 400 response
 * `call.receive` or `call.param` sends, or in a `ConfigError`.
 */
export interface ValidationIssue {
  readonly message: string;
  /**
   * Where in the body, such as `['items', 0, 'name']` (empty for the body
   * itself), or the parameter's name for `call.param`.
   */
  readonly path: readonly (string | number)[];
}

/**
 * Check `body` against `schema` and return the typed value, or throw an
 * `HttpError` 400 whose Problem Details list each issue under `errors`:
 * what `call.receive` does, for a body read some other way.
 */
export function validateBody<T>(body: unknown, schema: Schema<T>): Promise<T> {
  return validate(body, schema, 'The request body is invalid.', []);
}

/**
 * Check `value` against `schema` and return the typed value, or throw an
 * `HttpError` 400 with `detail` whose Problem Details list each issue under
 * `errors`, each path starting with `prefix`.
 */
export async function validate<T>(
  value: unknown,
  schema: Schema<T>,
  detail: string,
  prefix: readonly (string | number)[],
): Promise<T> {
  const result = await check(value, schema);
  if (!('issues' in result)) return result.value;
  if (result.cause instanceof HttpError) throw result.cause;
  throw new HttpError(400, detail, {
    extensions: {
      errors: result.issues.map((issue) => ({
        ...issue,
        path: [...prefix, ...issue.path],
      })),
    },
    cause: result.cause,
  });
}

/**
 * Check `value` against `schema`: the typed value, or each issue found. A
 * function schema that throws gives one issue, with the error as `cause`.
 */
export async function check<T>(
  value: unknown,
  schema: Schema<T>,
): Promise<
  | { readonly value: T }
  | { readonly issues: readonly ValidationIssue[]; readonly cause?: unknown }
> {
  // Check for a Standard Schema first: some (ArkType) are callable too.
  if (!('~standard' in schema)) {
    try {
      return { value: await schema(value) };
    } catch (error) {
      return {
        issues: [
          {
            message: error instanceof Error ? error.message : String(error),
            path: [],
          },
        ],
        cause: error,
      };
    }
  }
  const result = await schema['~standard'].validate(value);
  if (result.issues === undefined) return { value: result.value };
  return { issues: result.issues.map(toValidationIssue) };
}

function toValidationIssue(issue: SchemaIssue): ValidationIssue {
  return {
    message: issue.message,
    path: (issue.path ?? []).map((segment) => {
      const key = typeof segment === 'object' ? segment.key : segment;
      return typeof key === 'number' ? key : String(key);
    }),
  };
}
