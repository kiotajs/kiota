import { isReply, Reply } from './http.js';
import { toJsonValue } from './json-value.js';
import type { Logger } from './log.js';
import { check, type StandardSchema, type ValidationIssue } from './schema.js';
import type { ResponseDoc, RouteResponses } from './types.js';

/**
 * What the app does with what it sends against the route's `responses`
 * schemas. `'off'` (the default) sends it unchecked. Otherwise a body that
 * matches is sent as the schema returns it, and the mode says what a
 * mismatch does: `'warn'` logs it and sends the body as it is; `'throw'`
 * fails the request with `ResponseValidationError`.
 */
export type ResponseValidation = 'off' | 'warn' | 'throw';

/**
 * A response didn't match the schema its route gives for its status, with
 * `responses: 'throw'`. It fails the request like any error the handler
 * throws: a `500` that is logged and tells the client nothing about the
 * schema, unless an exception handler answers it.
 */
export class ResponseValidationError extends Error {
  override readonly name = 'ResponseValidationError';

  constructor(
    /** The route, such as `GET /orders/:id`. */
    readonly route: string,
    /** The status the response was to be sent with. */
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
}

/**
 * Checks what a route returned against the schema its `responses` give
 * for the status it goes out with. The body is checked as the client gets
 * it, as the JSON value `JSON.stringify` would send, so a `Date` is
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
   * with a body that passes, the schema's output in its place (its defaults
   * and transforms applied, and unknown fields dropped by a schema that
   * drops them, such as `z.object`); otherwise `value` itself, with
   * `'warn'`.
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
      if (!('issues' in result)) return sending(value, result.value);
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

/** `value` with `body` in its place, a `Reply`'s status and headers kept. */
function sending(value: unknown, body: unknown): unknown {
  return isReply(value) ? new Reply(value.status, body, value.headers) : body;
}

const skip = Symbol('skip');

/** The body as the client gets it, or `skip` for one that isn't checked. */
function asSent(body: unknown): unknown {
  if (unchecked(body)) return skip;
  if (typeof body === 'string') return body;
  const json = toJsonValue(body);
  return json === undefined ? skip : json;
}

/** Whether `body` is sent as it is: nothing, bytes or a stream. */
function unchecked(body: unknown): boolean {
  return (
    body === undefined ||
    ArrayBuffer.isView(body) ||
    body instanceof ArrayBuffer ||
    isStream(body)
  );
}

/** Whether `stream` can be read for its bytes, rather than only written to. */
export function isReadable(stream: object): boolean {
  return (
    stream instanceof Blob ||
    typeof (stream as { getReader?: unknown }).getReader === 'function' ||
    Symbol.asyncIterator in stream
  );
}

/** Whether `body` is a Node.js stream, a web stream or a `Blob`: JSON can't hold one. */
export function isStream(body: unknown): body is object {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body instanceof Blob ||
      typeof (body as { pipe?: unknown }).pipe === 'function' ||
      typeof (body as { getReader?: unknown }).getReader === 'function')
  );
}

function schemaOf(doc: ResponseDoc | undefined): StandardSchema | undefined {
  if (doc === undefined) return undefined;
  if ('~standard' in doc) return doc;
  return doc.schema;
}
