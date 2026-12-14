import { HttpError, isReply, Reply } from './http.js';
import type { Logger } from './log.js';
import { check, type StandardSchema, type ValidationIssue } from './schema.js';
import type { ResponseDoc, RouteResponses } from './types.js';

/**
 * Whether the app checks what it sends against the route's `responses`
 * schemas: `'off'` (the default), `'warn'` (log and send anyway) or
 * `'throw'` (fail the request with `ResponseValidationError`).
 */
export type ResponseValidation = 'off' | 'warn' | 'throw';

/**
 * A response didn't match the schema its route documents for its status,
 * with `checks: { responses: 'throw' }`. It fails the request as an error the
 * handler threw, and is logged. Unless a handler for
 * `ResponseValidationError` answers it, it is answered with a `500` whose
 * Problem Details say what didn't match (`detail`, and each issue under
 * `errors`, as a `400` lists them), so a failing test shows why. A
 * catch-all such as `exception(Error, 500)` leaves it alone, as it does an
 * `HttpError`. `'throw'` is for tests: a client must not see this.
 */
export class ResponseValidationError extends Error {
  override readonly name = 'ResponseValidationError';

  constructor(
    /** The route, such as `GET /orders/:id`. */
    readonly route: string,
    /** The status the response was sent with. */
    readonly status: number,
    /** Each problem the schema found, with where in the body it is. */
    readonly issues: readonly ValidationIssue[],
  ) {
    super(
      `${route} sent ${String(status)}, which doesn't match its schema:` +
        issues
          .map(
            ({ message, path }) =>
              `\n  - ${path.length > 0 ? `${path.join('.')}: ` : ''}${message}`,
          )
          .join(''),
    );
  }

  /** The `500` Problem Details that answer this error, naming each issue. */
  toReply(): Reply {
    return new HttpError(500, this.message, {
      title: 'Response does not match its schema',
      extensions: {
        route: this.route,
        errors: this.issues.map(({ message, path }) => ({ message, path })),
      },
    }).toReply();
  }
}

/**
 * Checks what a route returned against the schema its `responses` give
 * for the status it goes out with. The body is checked as the client gets
 * it: a JSON value goes through `JSON.stringify` first, so a `Date` is
 * checked as its ISO string. Strings are checked as they are; binary
 * bodies, streams and empty bodies are not checked, nor is a status the
 * route doesn't document with a schema.
 */
export class ResponseChecker {
  constructor(
    private readonly mode: ResponseValidation,
    private readonly log: Logger,
  ) {}

  get enabled(): boolean {
    return this.mode !== 'off';
  }

  /**
   * Check `value`, about to be sent with `status`, and return what to send:
   * with a body that passes, the schema's output in its place (so a schema
   * that drops unknown fields, such as `z.object`, drops them from the
   * response); otherwise `value` itself, in warn mode.
   */
  async check(
    value: unknown,
    status: number,
    responses: RouteResponses | undefined,
    route: string,
  ): Promise<unknown> {
    if (this.mode === 'off' || responses === undefined) return value;
    const schema = schemaOf(responses[status]);
    if (schema === undefined) return value;
    let issues: readonly ValidationIssue[];
    try {
      const sent = asSent(isReply(value) ? value.body : value);
      if (sent === skip) return value;
      const result = await check(sent, schema);
      if (!('issues' in result)) {
        return isReply(value)
          ? new Reply(value.status, result.value, value.headers)
          : result.value;
      }
      issues = result.issues;
    } catch (error) {
      // The check itself failed (a body JSON can't hold, a schema that
      // throws): an error in throw mode, never a failed request in warn.
      if (this.mode === 'throw') throw error;
      this.log.warn(
        `${route} sent ${String(status)}; its body could not be checked:`,
        error,
      );
      return value;
    }
    const error = new ResponseValidationError(route, status, issues);
    if (this.mode === 'throw') throw error;
    this.log.warn(error.message);
    return value;
  }
}

const skip = Symbol('skip');

/** The body as the client gets it, or `skip` for one that isn't checked. */
function asSent(body: unknown): unknown {
  if (body === undefined) return skip;
  if (typeof body === 'string') return body;
  if (
    ArrayBuffer.isView(body) ||
    body instanceof ArrayBuffer ||
    isStream(body)
  ) {
    return skip;
  }
  const json = JSON.stringify(body) as string | undefined;
  return json === undefined ? skip : (JSON.parse(json) as unknown);
}

function isStream(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    (typeof (body as { pipe?: unknown }).pipe === 'function' ||
      typeof (body as { getReader?: unknown }).getReader === 'function')
  );
}

function schemaOf(doc: ResponseDoc | undefined): StandardSchema | undefined {
  if (doc === undefined) return undefined;
  if ('~standard' in doc) return doc;
  return doc.schema;
}
