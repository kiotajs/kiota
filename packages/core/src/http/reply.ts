import { ApplicationError } from '../errors.js';

/**
 * Response headers by name, such as `{ location: '/users/7' }`. An array
 * sends the header once for each value, as two cookies need:
 * `{ 'set-cookie': ['a=1', 'b=2'] }`.
 */
export type ResponseHeaders = Readonly<
  Record<string, string | readonly string[]>
>;

/**
 * A response with a status and headers, for any engine. Return one from a
 * handler (or an interceptor) with `reply(...)`; engines receive every
 * response as a `Reply`.
 */
export class Reply<
  Status extends number | undefined = number | undefined,
  Body = unknown,
> {
  // Makes the class nominal for the types: a plain `{ status, body }`
  // returned by a handler is a body to send, not a `Reply`.
  declare private readonly kiotaReply: true;

  constructor(
    /** The status, or `undefined` to keep the one already set (200 by default). */
    readonly status: Status,
    /** What to send: any JSON value, text, bytes, a readable stream or a `Blob`; `undefined` sends an empty body. */
    readonly body: Body,
    /** Headers to set, by name, such as `{ location: '/users/7' }`. */
    readonly headers: ResponseHeaders = {},
  ) {
    if (status !== undefined) assertStatus(status, 200, 'A reply');
  }
}

/** Throw unless `status` is one HTTP has for a response, from `from` to 599. */
export function assertStatus(status: number, from: number, what: string): void {
  if (Number.isInteger(status) && status >= from && status <= 599) return;
  throw new ApplicationError(
    `${what} needs a status from ${String(from)} to 599, not ${String(status)}.`,
  );
}

/** Whether `value` is a `Reply`, without narrowing its type parameters to `any`. */
export function isReply(value: unknown): value is Reply {
  return value instanceof Reply;
}

/**
 * A response with a status, for any engine: `reply(201, user)`,
 * `reply(204)`, `reply(303, undefined, { location: '/users/7' })`. Throws an
 * `ApplicationError` for a status outside 200 to 599.
 */
export function reply<Status extends number, Body = undefined>(
  status: Status,
  body?: Body,
  headers?: ResponseHeaders,
): Reply<Status, Body> {
  return new Reply(status, body as Body, headers);
}

/**
 * Return it from a handler that responds itself through the engine's response
 * after it returns, such as with Express's `response.sendFile(...)` or in a
 * callback: the engine then sends nothing, and the app waits for that
 * response to finish. A handler that has already responded when it returns
 * needs it not; one that returns `undefined` without responding is answered
 * with `204 No Content`.
 *
 * @example
 * app.get('/report', inject([ExpressResponseKey], (response) => {
 *   response.sendFile('/srv/report.pdf');
 *   return respondsItself;
 * }));
 */
export const respondsItself: unique symbol = Symbol('kiota.respondsItself');
