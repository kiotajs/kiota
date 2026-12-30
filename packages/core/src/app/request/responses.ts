import { BODILESS } from '../../http/encode.js';
import { isJsonType } from '../../http/headers.js';
import { isReply, Reply, type ResponseHeaders } from '../../http/reply.js';
import { toJsonValue } from '../../http/json-value.js';
import { HttpError } from '../../http/problem.js';
import type { Call } from './call.js';
import { isStream } from '../../http/stream.js';
import {
  MAX_ISSUES,
  check,
  type StandardSchema,
  type ValidationIssue,
} from '../../http/schema.js';
import type { ResponseSpec, RouteInfo, RouteResponses } from './contract.js';

/**
 * What the app does with a body that doesn't match the schema its route's
 * `responses` give, or that goes out with a success status they don't list
 * though they list another: `'throw'` (the default) fails the request with
 * `ResponseValidationError`; `'warn'` logs it and sends the body as it is;
 * a function decides for each one.
 * A body that matches is sent as the schema returns it either way.
 */
export type ResponseMismatch = 'throw' | 'warn' | ResponseMismatchHandler;

/**
 * Decides what goes out in place of a body that doesn't match its schema.
 * It gets the error, the body as the client would have got it (its JSON
 * value), and the call, whose `method` and `route` say what was asked for.
 * What it returns is sent unchecked: a body, with the status and headers
 * the response had, a `reply(...)`, or nothing, for no body. Throw `error`
 * (or return it) to fail the request, as `'throw'` does.
 */
export type ResponseMismatchHandler = (
  error: ResponseValidationError,
  body: unknown,
  call: Call,
) => unknown;

/**
 * A response didn't match the schema its route gives for its status, or was
 * sent with a success status that isn't one of those the route documents (see
 * `documented`). The app's
 * `onResponseMismatch` says what then: by default it is thrown, and a function
 * gets it. Thrown, it fails the request like any error the handler throws: a
 * `500` that is logged and tells the client nothing about the schema, unless an
 * exception handler answers it.
 */
export class ResponseValidationError extends Error {
  override readonly name = 'ResponseValidationError';

  constructor(
    /** The route, such as `GET /orders/:id`. */
    readonly route: string,
    /** The status the response was to be sent with. */
    readonly status: number,
    /** The problems the schema found, the first 100 at most, with where in the body each is. */
    readonly issues: readonly ValidationIssue[],
    /**
     * The success statuses the route documents, when `status` is another
     * success: no schema says what the body may hold, so `issues` is empty.
     */
    readonly documented?: readonly number[],
  ) {
    super(
      documented === undefined
        ? `${route} sent ${String(status)}, which doesn't match its schema:` +
            issues
              .map(
                ({ message, path }) =>
                  `\n  - ${path.length > 0 ? `${path.join('.')}: ` : ''}${message}`,
              )
              .join('')
        : `${route} sent a body with ${String(status)}, but the successes it documents are ${documented.join(', ')}. Return ${replyWith(documented[0])}, or add ${String(status)} to its responses.`,
    );
  }
}

/** The call that answers with `status`, which may have no body in HTTP. */
function replyWith(status = 200): string {
  return `reply(${String(status)}${BODILESS.has(status) ? '' : ', body'})`;
}

/** A route, as its responses are checked. */
export interface CheckedRoute {
  readonly info: RouteInfo | undefined;
  /** `successesOf` its responses, worked out once. */
  readonly successes: readonly number[];
}

/** The success statuses `responses` document. */
export function successesOf(responses: RouteResponses = {}): number[] {
  return Object.keys(responses).map(Number).filter(isSuccess);
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/** Whether `status` is a success with a body that the route doesn't list, though it lists others. */
function isOtherSuccess(
  { info, successes }: CheckedRoute,
  status: number,
): boolean {
  return (
    info?.responses?.[status] === undefined &&
    successes.length > 0 &&
    isSuccess(status) &&
    !BODILESS.has(status)
  );
}

/** What the route documents for `status`: its own response, or `default` for a success beside those it lists. */
function responseFor(
  route: CheckedRoute,
  status: number,
): ResponseSpec | undefined {
  const responses = route.info?.responses;
  return isOtherSuccess(route, status)
    ? responses?.default
    : responses?.[status];
}

/**
 * Checks what a route returned against the schema its `responses` give
 * for the status it goes out with. The body is checked as the client gets
 * it, as the JSON value `JSON.stringify` would send, so a `Date` is
 * checked as its ISO string. Strings are checked as they are; binary
 * bodies, streams and empty bodies are not checked, nor is a status the
 * route doesn't document with a schema. One exception: a success that isn't
 * among those the route documents is checked against its `default` response,
 * and is a mismatch without one, since nothing says what its body may hold.
 */
export class ResponseChecker {
  constructor(private readonly mode: ResponseMismatch) {}

  /**
   * Check `value`, about to be sent with `status`, and return what to send:
   * with a body that passes, the schema's output in its place (its defaults
   * and transforms applied, and unknown fields dropped by a schema that
   * drops them, such as `z.object`); otherwise `value` itself, with
   * `'warn'`, or what the app's function gives in its place.
   */
  async check(
    value: unknown,
    status: number,
    checked: CheckedRoute,
    call: Call,
  ): Promise<unknown> {
    const { info, successes } = checked;
    const doc = responseFor(checked, status);
    const schema = schemaOf(doc);
    const undocumented = doc === undefined && isOtherSuccess(checked, status);
    if (info === undefined || (schema === undefined && !undocumented)) {
      return value;
    }
    const route = `${info.method} ${info.path}`;
    let sent: unknown;
    let issues: readonly ValidationIssue[] = [];
    try {
      sent = toJsonBody(isReply(value) ? value.body : value);
      if (sent === skip) return value;
      if (schema !== undefined) {
        const result = await check(sent, schema, MAX_ISSUES);
        if (!('issues' in result)) return withBody(value, result.value);
        issues = result.issues;
      }
    } catch (error) {
      // The check itself failed (a body JSON can't hold, a schema that
      // throws): never a failed request in warn, an error otherwise.
      if (this.mode !== 'warn') throw error;
      call.log.warn(
        { err: error },
        `${route} sent ${String(status)}; its body could not be checked`,
      );
      return value;
    }
    const error = new ResponseValidationError(
      route,
      status,
      issues,
      undocumented ? successes : undefined,
    );
    if (this.mode === 'throw') throw error;
    if (this.mode === 'warn') {
      call.log.warn(error.message);
      return value;
    }
    const instead = await this.mode(error, sent, call);
    // Returned rather than thrown: an error is never a body to send.
    if (
      instead instanceof HttpError ||
      instead instanceof ResponseValidationError
    ) {
      throw instead;
    }
    if (isReply(instead)) return instead;
    // No body, with the status there is: `undefined` alone would be a 204.
    if (instead === undefined && !isReply(value))
      return new Reply(undefined, undefined);
    // As the handler returned it, so interceptors read it the same way.
    return withBody(value, instead);
  }
}

/**
 * `reply`, about to be sent with `status`, with what `route`'s
 * `responses` say of its type: the `contentType` they give, or
 * `application/problem+json` for the JSON of an error status. A type the
 * reply has wins, and so does one of the server's response: `typed` is
 * whether that has one. Bytes and streams sent with a success that only
 * `default` covers don't take its type when it has a schema: nothing checked
 * that they are what it describes.
 */
export function withDeclaredType(
  reply: Reply,
  status: number,
  route: CheckedRoute,
  typed: boolean,
): Reply {
  const { body } = reply;
  const doc = responseFor(route, status);
  if (doc === undefined || body === undefined || typed) return reply;
  if (hasType(reply.headers) || BODILESS.has(status)) return reply;
  // A Blob says its own type.
  if (body instanceof Blob && body.type !== '') return reply;
  const raw = unchecked(body);
  if (raw && schemaOf(doc) !== undefined && isOtherSuccess(route, status)) {
    return reply;
  }
  const json = !raw && typeof body !== 'string';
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
