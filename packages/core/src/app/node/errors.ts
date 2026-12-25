import { HttpError } from '../http/reply.js';

/**
 * `error` as the `HttpError` to answer it with, when it is the client's
 * mistake: an `HttpError` as it is, or an error with a `4xx` `status` or
 * `statusCode`, as Express middleware and Fastify plugins throw, such as
 * `express.json()`'s for a malformed body. Its message becomes the `detail`
 * only when it says it may be shown (`expose`), its string `headers` are
 * kept (such as `Allow` on a `405`), and it is the `cause`. `undefined` for
 * any other error.
 */
export function toClientHttpError(error: unknown): HttpError | undefined {
  if (error instanceof HttpError) return error;
  const status = statusOf(error);
  return status !== undefined && status < 500
    ? asHttpError(error, status)
    : undefined;
}

/** `error` as an `HttpError` whatever it is: with its `4xx` or `5xx` status, or `500`. */
export function toHttpError(error: unknown): HttpError {
  return toClientHttpError(error) ?? asHttpError(error, statusOf(error) ?? 500);
}

/** The error status an error carries, if any. */
function statusOf(error: unknown): number | undefined {
  const { status, statusCode } = fields(error);
  const given = typeof status === 'number' ? status : statusCode;
  return typeof given === 'number' &&
    Number.isInteger(given) &&
    given >= 400 &&
    given <= 599
    ? given
    : undefined;
}

function asHttpError(error: unknown, status: number): HttpError {
  const { expose, message, headers } = fields(error);
  const strings =
    typeof headers === 'object' && headers !== null
      ? Object.entries(headers).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        )
      : [];
  return new HttpError(
    status,
    expose === true && typeof message === 'string' ? message : undefined,
    { cause: error, headers: Object.fromEntries(strings) },
  );
}

function fields(error: unknown): Record<string, unknown> {
  return typeof error === 'object' && error !== null
    ? (error as Record<string, unknown>)
    : {};
}
