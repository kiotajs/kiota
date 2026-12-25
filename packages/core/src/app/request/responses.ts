import { BODILESS } from '../../http/encode.js';
import { isJsonType } from '../../http/headers.js';
import { isReply, Reply, type ResponseHeaders } from '../../http/reply.js';
import { toJsonValue } from '../../http/json-value.js';
import type { Logger } from '../log.js';
import { isStream } from '../../http/stream.js';
import {
  check,
  type StandardSchema,
  type ValidationIssue,
} from '../../http/schema.js';
import type { ResponseSpec, RouteResponses } from './contract.js';

/**
 * What the app does with a body that doesn't match the schema its route's
 * `responses` give: `'throw'` (the default) fails the request with
 * `ResponseValidationError`; `'warn'` logs it and sends the body as it is.
 * A body that matches is sent as the schema returns it either way.
 */
export type ResponseMismatch = 'throw' | 'warn';

/**
 * A response didn't match the schema its route gives for its status, and
 * the app's `onResponseMismatch` isn't `'warn'`. It fails the request like
 * any error the handler throws: a `500` that is logged and tells the client
 * nothing about the schema, unless an exception handler answers it.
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
    private readonly mode: ResponseMismatch,
    private readonly log: Logger,
  ) {}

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
    const schema = schemaOf(responses?.[status]);
    if (schema === undefined) return value;
    let issues: readonly ValidationIssue[];
    try {
      const sent = toJsonBody(isReply(value) ? value.body : value);
      if (sent === skip) return value;
      const result = await check(sent, schema);
      if (!('issues' in result)) return withBody(value, result.value);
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

/**
 * `reply`, about to be sent with `status`, with what the route's
 * `responses` say of its type: the `contentType` they give, or
 * `application/problem+json` for the JSON of an error status. A type the
 * reply has wins, and so does one of the server's response: `typed` is
 * whether that has one.
 */
export function withDeclaredType(
  reply: Reply,
  status: number,
  responses: RouteResponses | undefined,
  typed: boolean,
): Reply {
  const { body } = reply;
  const doc = responses?.[status];
  if (doc === undefined || body === undefined || typed) return reply;
  if (hasType(reply.headers) || BODILESS.has(status)) return reply;
  // A Blob says its own type.
  if (body instanceof Blob && body.type !== '') return reply;
  const json = !unchecked(body) && typeof body !== 'string';
  const declared = '~standard' in doc ? undefined : doc.contentType;
  const type = declared ?? (json && status >= 400 ? PROBLEM : undefined);
  if (type === undefined) return reply;
  // A string whose schema and type are given is a JSON value, not JSON text.
  const encode =
    typeof body === 'string' &&
    schemaOf(doc) !== undefined &&
    isJsonType(declared);
  return new Reply(reply.status, encode ? JSON.stringify(body) : body, {
    ...reply.headers,
    'content-type': type,
  });
}

const PROBLEM = 'application/problem+json';

function hasType(headers: ResponseHeaders): boolean {
  return Object.keys(headers).some(
    (name) => name.toLowerCase() === 'content-type',
  );
}

/** `value` with `body` in its place, a `Reply`'s status and headers kept. */
function withBody(value: unknown, body: unknown): unknown {
  return isReply(value) ? new Reply(value.status, body, value.headers) : body;
}

const skip = Symbol('skip');

/** The body as the client gets it, or `skip` for one that isn't checked. */
function toJsonBody(body: unknown): unknown {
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

function schemaOf(doc: ResponseSpec | undefined): StandardSchema | undefined {
  if (doc === undefined) return undefined;
  if ('~standard' in doc) return doc;
  return doc.schema;
}
