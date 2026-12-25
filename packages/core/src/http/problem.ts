import { STATUS_CODES } from 'node:http';
import { Reply, assertStatus, type ResponseHeaders } from './reply.js';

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
 * Any other error nothing in the application answers is logged, and sent as
 * a `500` that says nothing of it.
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

/**
 * `error` as the `HttpError` to answer it with, when it is the client's
 * mistake: an `HttpError` as it is, or an error with a `4xx` `status` or
 * `statusCode`, as middleware and plugins of web frameworks throw. Its
 * message becomes the `detail` only when it says it may be shown (`expose`),
 * its string `headers` are kept (such as `Allow` on a `405`), and it is the
 * `cause`. `undefined` for any other error.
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
