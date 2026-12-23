import { HttpError, isReply, Reply } from './http.js';
import type { Logger } from './log.js';
import { projector, toJsonValue, type Projector } from './project.js';
import { check, type StandardSchema, type ValidationIssue } from './schema.js';
import { toJsonSchema, type JsonSchemaConverter } from './json-schema.js';
import type { ResponseDoc, RouteInfo, RouteResponses } from './types.js';

/**
 * What the app does with what it sends against the route's `responses`
 * schemas: `'off'` (the default) nothing; `'strip'` drops the fields the
 * schema doesn't list, without checking; `'warn'` checks, logs a mismatch
 * and sends anyway; `'throw'` checks and fails the request with
 * `ResponseValidationError`.
 */
export type ResponseValidation = 'off' | 'strip' | 'warn' | 'throw';

/**
 * A response didn't match the schema its route documents for its status,
 * with `responses: 'throw'`. It fails the request as an error the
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
 * it, as the JSON value `JSON.stringify` would send, so a `Date` is
 * checked as its ISO string. With `'strip'`, it is only trimmed to the
 * fields the schema's JSON Schema lists, not checked. Strings are checked as they are; binary
 * bodies, streams and empty bodies are not checked, nor is a status the
 * route doesn't document with a schema.
 */
export class ResponseChecker {
  /** Each schema's projector, or `null` for one without JSON Schema. */
  readonly #projectors = new WeakMap<StandardSchema, Projector | null>();

  constructor(
    private readonly mode: ResponseValidation,
    private readonly log: Logger,
    private readonly convert: JsonSchemaConverter | undefined,
  ) {}

  get enabled(): boolean {
    return this.mode !== 'off';
  }

  /**
   * With `'strip'`, build the projector of every schema `routes` document,
   * as the app starts: a schema that can't become a JSON Schema is
   * reported now, not on the first request that uses it.
   */
  prepare(routes: readonly RouteInfo[]): void {
    if (this.mode !== 'strip') return;
    for (const route of routes) {
      for (const [status, doc] of Object.entries(route.responses ?? {})) {
        const schema = schemaOf(doc as ResponseDoc | undefined);
        if (schema !== undefined && status !== 'default') {
          this.#projector(
            schema,
            `${route.method} ${route.path}`,
            Number(status),
          );
        }
      }
    }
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
    if (this.mode === 'strip') {
      const project = this.#projector(schema, route, status);
      if (project !== undefined) {
        const body = isReply(value) ? value.body : value;
        if (unchecked(body)) return value;
        return sending(value, project(body));
      }
      // No JSON Schema to trim by: check it as `'warn'` does.
    }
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

  /**
   * The projector for `schema`, built once from its JSON Schema, or
   * `undefined` when it has none (warned about once).
   */
  #projector(
    schema: StandardSchema,
    route: string,
    status: number,
  ): Projector | undefined {
    const known = this.#projectors.get(schema);
    if (known !== undefined) return known ?? undefined;
    let built: Projector | null = null;
    try {
      const json = toJsonSchema(schema, 'input', this.convert);
      if (json !== undefined) built = projector(json);
    } catch {
      // Treated as having none.
    }
    if (built === null) {
      this.log.warn(
        `${route} ${String(status)}: its schema has no JSON Schema to strip by (Standard JSON Schema, or the app's toJsonSchema), so its responses are checked as with 'warn'.`,
      );
    }
    this.#projectors.set(schema, built);
    return built ?? undefined;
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
