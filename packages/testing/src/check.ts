import { HttpError, type Schema, type ValidationIssue } from '@kiotajs/core';

// What the application does with a request's input, copied for `testCall`
// (the core keeps its own out of its public API); the tests of testCall
// check the two answer alike.

/**
 * Check `value` against `schema` and return the typed value, or throw an
 * `HttpError` 400 with `detail` whose Problem Details list each issue under
 * `errors`, as the app answers an invalid request.
 */
export async function validate<T>(
  value: unknown,
  schema: Schema<T>,
  detail: string,
): Promise<T> {
  // Check for a Standard Schema first: some (ArkType) are callable too.
  if (!('~standard' in schema)) {
    try {
      return await schema(value);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw invalid(detail, [{ message: message(error), path: [] }], error);
    }
  }
  const result = await schema['~standard'].validate(value);
  if (result.issues === undefined) return result.value;
  throw invalid(
    detail,
    result.issues.map((issue) => ({
      message: issue.message,
      path: (issue.path ?? []).map((segment) => {
        const key = typeof segment === 'object' ? segment.key : segment;
        return typeof key === 'number' ? key : String(key);
      }),
    })),
  );
}

function invalid(
  detail: string,
  errors: readonly ValidationIssue[],
  cause?: unknown,
): HttpError {
  return new HttpError(400, detail, { extensions: { errors }, cause });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The query as a schema checks it: a string for a key given once, an array for one given more. */
export function queryObject(query: URLSearchParams): Record<string, unknown> {
  return Object.fromEntries(
    [...new Set(query.keys())].map((key) => {
      const values = query.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }),
  );
}
