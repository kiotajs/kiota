import { HttpError } from './problem.js';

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
 * How a value is checked, by a route's input schemas, `call.readBody`
 * and configuration keys: a Standard Schema, or a function
 * (sync or async) that takes the value, `In`, and returns the typed value,
 * throwing a `ValidationError` when the value is invalid. A configuration
 * schema's function takes the source, `Schema<T, ConfigSource>`, and may
 * throw any error to refuse it.
 */
export type Schema<T, In = unknown> =
  StandardSchema<T> | ((value: In) => T | Promise<T>);

/**
 * One problem a schema found: an invalid field in the 400 response an
 * invalid request gets, or in a `ConfigError`.
 */
export interface ValidationIssue {
  readonly message: string;
  /**
   * Where in the body, such as `['items', 0, 'name']` (empty for the body
   * itself), starting with the parameter's name for path parameters.
   */
  readonly path: readonly (string | number)[];
}

/**
 * What a function schema throws to refuse a value:
 * `throw new ValidationError('Expected a text')`, or with a list of issues,
 * each with where in the value it is. A request's client gets them in the
 * `400`; any other error a function schema throws is a fault of the schema, and
 * fails the request as one a handler throws does.
 */
export class ValidationError extends Error {
  override readonly name = 'ValidationError';
  readonly issues: readonly ValidationIssue[];

  constructor(
    issues: string | readonly ValidationIssue[],
    options?: ErrorOptions,
  ) {
    const list =
      typeof issues === 'string' ? [{ message: issues, path: [] }] : issues;
    super(list.map(({ message }) => message).join('\n'), options);
    this.issues = list;
  }
}

/**
 * How many issues of a request or a response are reported, at most. The
 * client decides how many a body has: without a limit, a small one with
 * thousands of invalid items gets an answer many times its size.
 */
export const MAX_ISSUES = 100;

/**
 * Check `value` against `schema` and return the typed value, or throw an
 * `HttpError` 400 with `detail` whose Problem Details list the issues, up to
 * `MAX_ISSUES` of them, under `errors`. What a function schema throws that
 * isn't a `ValidationError` is rethrown.
 */
export async function validate<T>(
  value: unknown,
  schema: Schema<T>,
  detail: string,
): Promise<T> {
  const result = await check(value, schema, MAX_ISSUES);
  if (!('issues' in result)) return result.value;
  if ('cause' in result && !(result.cause instanceof ValidationError)) {
    throw result.cause;
  }
  throw new HttpError(400, detail, {
    extensions: { errors: result.issues },
    ...('cause' in result ? { cause: result.cause } : {}),
  });
}

/**
 * Check `value` against `schema`: the typed value, or each issue found. A
 * function schema that throws gives the issues of its `ValidationError`, or
 * one for any other error, with the error as `cause`. Gives the first `limit`
 * issues when there are more.
 */
export async function check<T>(
  value: unknown,
  schema: Schema<T, never>,
  limit = Infinity,
): Promise<
  | { readonly value: T }
  | { readonly issues: readonly ValidationIssue[]; readonly cause?: unknown }
> {
  // Check for a Standard Schema first: some (ArkType) are callable too.
  if (!('~standard' in schema)) {
    try {
      return { value: await (schema as (value: unknown) => T)(value) };
    } catch (error) {
      if (error instanceof ValidationError) {
        return { issues: error.issues.slice(0, limit), cause: error };
      }
      const message = error instanceof Error ? error.message : String(error);
      return { issues: [{ message, path: [] }], cause: error };
    }
  }
  const result = await schema['~standard'].validate(value);
  if (result.issues === undefined) return { value: result.value };
  return { issues: result.issues.slice(0, limit).map(toValidationIssue) };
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
