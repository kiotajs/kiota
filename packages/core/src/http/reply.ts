import { STATUS_CODES } from 'node:http';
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
 * Return it from a handler that responds itself through `call.response`
 * after it returns, such as with Express's `response.sendFile(...)` or in a
 * callback: the engine then sends nothing, and the app waits for that
 * response to finish. A handler that has already responded when it returns
 * needs it not; one that returns `undefined` without responding is answered
 * with `204 No Content`.
 *
 * @example
 * app.get('/report', ({ response }) => {
 *   response.sendFile('/srv/report.pdf');
 *   return respondsItself;
 * });
 */
export const respondsItself: unique symbol = Symbol('kiota.respondsItself');

/** Options for `HttpError`. */
export interface HttpErrorOptions {
  /**
   * A URI that names the kind of problem, for clients to tell problems with
   * the same status apart, such as `https://example.com/problems/out-of-stock`.
   * Defaults to `about:blank`: nothing beyond what the status says.
   */
  readonly type?: string;
  /** A short summary for the problem's `title`. Defaults to the status text, such as `Not Found`. */
  readonly title?: string;
  /**
   * More members for the problem details body, such as `{ errors: [...] }`.
   * They never replace the standard `type`, `title`, `status` and `detail`.
   */
  readonly extensions?: Readonly<Record<string, unknown>>;
  /** The error that led to this one, kept as `cause`; never sent to the client. */
  readonly cause?: unknown;
  /**
   * Headers to send with the response, by name, such as
   * `{ 'www-authenticate': 'Bearer' }` on a `401` or `{ 'retry-after': '120' }`
   * on a `503`. `content-type` is always `application/problem+json`.
   */
  readonly headers?: ResponseHeaders;
}

/**
 * What `exception(type, status, options)` says about the problem: its
 * `type` and `title`, the same for every error of the class.
 */
export type ProblemOptions = Pick<HttpErrorOptions, 'type' | 'title'>;

/**
 * Thrown to answer with an HTTP error, from a handler, an interceptor or a
 * service they use. The application turns it into a Problem Details
 * response (RFC 9457, `application/problem+json`) on any engine:
 *
 * `{ type: 'about:blank', title: 'Not Found', status: 404, detail: 'No user 7' }`
 *
 * Other errors go to the engine, which reports them its own way.
 */
export class HttpError extends Error {
  override readonly name = 'HttpError';
  /** The problem's `type`, from `options.type`. */
  readonly type: string;
  readonly title: string;
  readonly extensions: Readonly<Record<string, unknown>>;
  /** Headers sent with the response, from `options.headers`. */
  readonly headers: ResponseHeaders;
  readonly #hasDetail: boolean;

  constructor(
    /** The HTTP status to answer with, from 400 to 599, such as `404`. */
    readonly status: number,
    /** The problem's `detail`, for the client. Leave it out for none. */
    message?: string,
    options: HttpErrorOptions = {},
  ) {
    super(
      message ?? options.title ?? STATUS_CODES[status] ?? String(status),
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    assertStatus(status, 400, 'An HttpError');
    this.type = options.type ?? 'about:blank';
    this.title = options.title ?? STATUS_CODES[status] ?? 'Error';
    this.extensions = options.extensions ?? {};
    this.headers = options.headers ?? {};
    this.#hasDetail = message !== undefined;
  }

  /** The Problem Details response for this error. */
  toReply(): Reply {
    return new Reply(
      this.status,
      {
        ...this.extensions,
        type: this.type,
        title: this.title,
        status: this.status,
        ...(this.#hasDetail ? { detail: this.message } : {}),
      },
      {
        ...withoutContentType(this.headers),
        'content-type': 'application/problem+json',
      },
    );
  }
}

/** `headers` without any `content-type`, whatever its case. */
function withoutContentType(headers: ResponseHeaders): ResponseHeaders {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name.toLowerCase() !== 'content-type',
    ),
  );
}
