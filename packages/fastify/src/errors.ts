import { HttpError } from '@kiotajs/core';
import { toClientHttpError } from '@kiotajs/core/engine';

/**
 * `error` as the `HttpError` to answer it with, when it is the client's
 * mistake, as `toClientHttpError` tells. Fastify's own errors, whose codes
 * begin with `FST_`, give their message as the `detail`: Fastify writes
 * them for the client.
 */
export function refusal(error: unknown): HttpError | undefined {
  const refused = toClientHttpError(error);
  if (refused === undefined || refused === error) return refused;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code !== 'string' || !code.startsWith('FST_')) return refused;
  return new HttpError(refused.status, String(message), {
    cause: error,
    headers: refused.headers,
  });
}
