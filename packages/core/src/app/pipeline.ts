import type { Container, Scope } from '../di/index.js';
import { validate, validateBody, type Schema } from './schema.js';
import type { EngineExchange, HttpEngine } from './engine.js';
import { ApplicationError } from './errors.js';
import type { ExceptionHandlers } from './exceptions.js';
import { HttpError, Reply, isReply, responded } from './http.js';
import { RequestLog, RequestLogger, levelEnabled, type Logger } from './log.js';
import { readParam, readQuery, type RequestView } from './request.js';
import { ResponseValidationError, type ResponseChecker } from './responses.js';
import { ServiceRef } from './service.js';
import type {
  Call,
  CallInput,
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
  RequestHandler,
  ResponseHook,
  ResponseInfo,
  RouteInfo,
  RouteInput,
} from './types.js';

/** A call on an engine whose request and response are `Req` and `Res`. */
type AnyCall<Req, Res> = Call<HttpEngine<Req, Res>>;

/** What the pipeline runs for one route (or the 404). */
export interface Target<Req, Res> {
  readonly handler: HandlerLike<HttpEngine<Req, Res>>;
  readonly interceptors: readonly InterceptorLike<HttpEngine<Req, Res>>[];
  /** The route's input schemas and documentation; none for the 404. */
  readonly input: RouteInput | RouteInfo;
  /** The exception handlers that apply, nearest (the route's innermost group) first, the app's last. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/** The headers `call.setHeader` set, by lower-case name: the name as given and the value. */
type CallHeaders = Map<string, readonly [string, string]>;

/** What the pipeline needs to know of a call it made: its signal, once read. */
interface CallState {
  signal?: AbortSignal;
}

/** Writes a trace line about one request, when tracing is on. */
type Trace = ((message: string, ...data: unknown[]) => void) | undefined;

/**
 * Runs one request: opens its scope (holding the request and response),
 * runs the interceptors and the handler, maps errors through the exception
 * handlers, and has the engine send the result.
 */
export class RequestPipeline<Req, Res> {
  readonly #engine: HttpEngine<Req, Res>;
  readonly #container: Container;
  readonly #onResponse: readonly ResponseHook<HttpEngine<Req, Res>>[];
  readonly #log: Logger;
  readonly #responses: ResponseChecker;

  constructor(
    engine: HttpEngine<Req, Res>,
    container: Container,
    onResponse: readonly ResponseHook<HttpEngine<Req, Res>>[],
    log: Logger,
    responses: ResponseChecker,
  ) {
    this.#responses = responses;
    this.#engine = engine;
    this.#container = container;
    this.#onResponse = onResponse;
    this.#log = log;
  }

  async handle(
    target: Target<Req, Res>,
    exchange: EngineExchange<Req, Res>,
  ): Promise<void> {
    const { input } = target;
    const log = new RequestLogger(this.#log);
    await using scope = this.#container
      .createScope()
      .value(this.#engine.request, exchange.request)
      .value(this.#engine.response, exchange.response)
      .value(RequestLog, log);
    const headers: CallHeaders = new Map();
    const state: CallState = {};
    const call = this.#call(exchange, scope, log, headers, state);
    const started = performance.now();
    // Checked once per request: when trace is off, no message is built.
    const trace = this.#tracer(call);
    trace?.(
      'method' in input
        ? `matched route ${input.method} ${input.path}`
        : 'matched no route',
    );
    const thrown: { error?: unknown } = {};
    try {
      await this.#answer(target, exchange, call, headers, thrown, trace);
    } catch (error) {
      if (cancelled(error, state)) {
        // The client is gone: nobody to answer, nothing for the engine to report.
        trace?.('the client went away; the request ended unanswered', error);
        await this.#notify(call, { status: undefined, error }, started);
        return;
      }
      // Not answered: the engine reports the error its own way.
      trace?.(`${describe(error)} not answered; left to the engine`, error);
      await this.#notify(call, { status: undefined, error }, started, error);
      throw error;
    }
    // A handler that responds itself may still be sending: wait, so hooks
    // see the final status and the scope outlives the response.
    await exchange.finished();
    const status = exchange.statusCode();
    // An error answered with a server error status, such as by
    // `exception(Error, 500)`, is still a fault to look into. One thrown as
    // an `HttpError` was meant as the answer, and one that is `call.signal`'s
    // reason was the client leaving.
    if (
      'error' in thrown &&
      !(thrown.error instanceof HttpError) &&
      !cancelled(thrown.error, state) &&
      status >= 500
    ) {
      call.log.error('A request failed:', thrown.error);
    }
    trace?.(
      `responded ${String(status)} in ${(performance.now() - started).toFixed(1)}ms`,
    );
    await this.#notify(call, { status, ...thrown }, started);
  }

  /**
   * A `Trace` prefixing each line with the request, or none when trace is
   * off. Tracing is best effort: a logger (or a request view) that throws
   * never changes how the request is answered.
   */
  #tracer(call: AnyCall<Req, Res>): Trace {
    const log = call.log;
    if (!safely(() => levelEnabled(log, 'trace'))) return undefined;
    return (message, ...data) => {
      safely(() => {
        log.trace(`${call.method} ${call.path}: ${message}`, ...data);
      });
    };
  }

  /**
   * Run the interceptors and the handler, map what they throw (recording it
   * in `thrown`), and send the result.
   */
  async #answer(
    target: Target<Req, Res>,
    exchange: EngineExchange<Req, Res>,
    call: AnyCall<Req, Res>,
    headers: CallHeaders,
    thrown: { error?: unknown },
    trace: Trace,
  ): Promise<void> {
    const { handler, interceptors, input } = target;
    const { scope } = call;
    const run = async (
      index: number,
      current: AnyCall<Req, Res>,
    ): Promise<unknown> => {
      const interceptor = interceptors[index];
      if (interceptor === undefined) {
        current = await checkInput(current, input);
        const value = thrownIfError(
          handler instanceof ServiceRef
            ? await scope.get(handler.key).handle(current)
            : typeof handler === 'function'
              ? await handler(current)
              : await handler.handle(current),
        );
        // Inside the chain, so interceptors see a mismatch as the handler's
        // error (a transaction interceptor rolls back).
        return this.#checkResponse(value, exchange, input);
      }
      let called = false;
      const next: RequestHandler<HttpEngine<Req, Res>> = {
        handle: (passed: AnyCall<Req, Res> | undefined) => {
          if (called) {
            return Promise.reject(
              new ApplicationError(
                'An interceptor called next.handle() twice.',
              ),
            );
          }
          called = true;
          // A plain JavaScript caller may leave the call out, as with next().
          return run(index + 1, passed ?? current);
        },
      };
      if (interceptor instanceof ServiceRef) {
        return thrownIfError(
          await scope.get(interceptor.key).intercept(current, next),
        );
      }
      return thrownIfError(
        typeof interceptor === 'function'
          ? await interceptor(current, next)
          : await interceptor.intercept(current, next),
      );
    };
    let value: unknown;
    try {
      value = await run(0, call);
    } catch (error) {
      thrown.error = error;
      // Too late to answer: the engine cuts the response.
      if (exchange.headersSent()) throw error;
      value = await this.#recover(error, call, target, exchange, thrown, trace);
    }
    // The handler responds itself, later.
    if (value === responded) return;
    if (value === undefined) {
      // It responded itself already, or has nothing to send: say so, rather
      // than leave the client waiting. A status it set is kept.
      if (exchange.headersSent()) return;
      const status = exchange.statusCode() === 200 ? 204 : undefined;
      await exchange.respond(
        withHeaders(new Reply(status, undefined), headers, exchange),
      );
      return;
    }
    await exchange.respond(
      withHeaders(
        isReply(value) ? value : new Reply(undefined, value),
        headers,
        exchange,
      ),
    );
  }

  /**
   * Run the response hooks, in the order added. A failing one doesn't stop
   * the others; its error is thrown after them, with `unanswered` (the
   * request's own error) first when there is one.
   */
  async #notify(
    call: AnyCall<Req, Res>,
    outcome: { readonly status: number | undefined; readonly error?: unknown },
    started: number,
    ...unanswered: unknown[]
  ): Promise<void> {
    if (this.#onResponse.length === 0) return;
    const info: ResponseInfo = {
      ...outcome,
      duration: performance.now() - started,
    };
    const errors: unknown[] = [];
    for (const hook of this.#onResponse) {
      try {
        await hook(call, info);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 0) return;
    const all = [...unanswered, ...errors];
    if (all.length === 1) throw all[0];
    throw new AggregateError(all, 'A response hook failed.');
  }

  /**
   * With response validation on, check what is about to be sent against
   * the route's `responses` schema for its status, and return what to send
   * (the schema's output, when the body passes).
   */
  async #checkResponse(
    value: unknown,
    exchange: EngineExchange<Req, Res>,
    input: RouteInput | RouteInfo,
  ): Promise<unknown> {
    if (!this.#responses.enabled || !('method' in input)) return value;
    if (value === undefined || value === responded) return value;
    // Answered through `call.response` already: the value is never sent.
    if (exchange.headersSent()) return value;
    const status =
      (isReply(value) ? value.status : undefined) ?? exchange.statusCode();
    return this.#responses.check(
      value,
      status,
      input.responses,
      `${input.method} ${input.path}`,
    );
  }

  /** The call for one request; it asks the engine about the request only when read. */
  #call(
    exchange: EngineExchange<Req, Res>,
    scope: Scope,
    log: RequestLogger,
    headers: CallHeaders,
    state: CallState,
  ): AnyCall<Req, Res> {
    let body: Promise<unknown> | undefined;
    let raw: Promise<Uint8Array> | undefined;
    let view: RequestView | undefined;
    const read = (): RequestView => (view ??= exchange.readRequest());
    return {
      request: exchange.request,
      response: exchange.response,
      scope,
      log,
      input: NO_INPUT,
      setHeader: (name: string, value: string) => {
        checkHeader(name, value);
        headers.set(name.toLowerCase(), [name, value]);
      },
      addLogFields: (fields) => {
        log.add(fields);
      },
      get method() {
        return read().method;
      },
      get path() {
        return read().path;
      },
      get params() {
        return read().params;
      },
      get query() {
        return read().query;
      },
      get headers() {
        return read().headers;
      },
      get signal() {
        return (state.signal ??=
          exchange.signal?.() ?? new AbortController().signal);
      },
      readBody: async <T>(schema: Schema<T>): Promise<T> => {
        body ??= Promise.resolve(exchange.readBody());
        return validateBody(await body, schema);
      },
      rawBody: () => (raw ??= readRawBody(exchange)),
      param: (name: string) => readParam(read(), name),
      readQuery: <T>(schema: Schema<T>) => readQuery(read(), schema),
    };
  }

  /**
   * The response for `error`, from its exception handler or as an
   * `HttpError`; rethrows the rest. An exception handler that throws
   * another error has it mapped too, by a handler not used yet. One that
   * returns nothing and sends nothing hasn't answered: the error is handled
   * as if it had no handler. A plain value answering an `HttpError` is sent
   * with the error's status. A mismatch in what an exception handler
   * returns replaces the error in `thrown`: it is what the answer reports.
   */
  async #recover(
    error: unknown,
    call: AnyCall<Req, Res>,
    target: Target<Req, Res>,
    exchange: EngineExchange<Req, Res>,
    thrown: { error?: unknown },
    trace: Trace,
    used = new Set<ExceptionHandler<never, HttpEngine<Req, Res>>>(),
  ): Promise<unknown> {
    const handler = findHandler(target.exceptions, error, used);
    if (handler !== undefined) {
      used.add(handler);
      trace?.(`${describe(error)} passed to its exception handler`, error);
      let value: unknown;
      try {
        value = thrownIfError(await handler(error as never, call));
        if (
          value !== undefined &&
          value !== responded &&
          error instanceof HttpError &&
          !isReply(value)
        ) {
          value = new Reply(error.status, value);
        }
        value = await this.#checkResponse(value, exchange, target.input);
      } catch (next) {
        if (next instanceof ResponseValidationError) thrown.error = next;
        trace?.(`the exception handler threw ${describe(next)}`, next);
        return this.#recover(next, call, target, exchange, thrown, trace, used);
      }
      if (value !== undefined) return value;
      // It responded itself through `call.response`.
      if (exchange.headersSent()) return undefined;
    }
    if (
      error instanceof HttpError ||
      error instanceof ResponseValidationError
    ) {
      trace?.(`${describe(error)} answered with its own response`, error);
      return error.toReply();
    }
    throw error;
  }
}

/**
 * The handler for `error` from the nearest of `levels` that has one not
 * `used` yet (by an earlier attempt to answer the request).
 */
function findHandler<Req, Res>(
  levels: readonly ExceptionHandlers<Req, Res>[],
  error: unknown,
  used: ReadonlySet<ExceptionHandler<never, HttpEngine<Req, Res>>>,
): ExceptionHandler<never, HttpEngine<Req, Res>> | undefined {
  for (const level of levels) {
    const handler = level.find(error);
    if (handler !== undefined && !used.has(handler)) return handler;
  }
  return undefined;
}

/** What `call.input` holds before the route's schemas are checked. */
const NO_INPUT: CallInput = Object.freeze({});

/**
 * `reply` with the headers `call.setHeader` set, under the ones it has of
 * the same name (whatever their case) and the ones the engine's response
 * already has: `reply` itself when none were set.
 */
function withHeaders<Req, Res>(
  reply: Reply,
  headers: CallHeaders,
  exchange: EngineExchange<Req, Res>,
): Reply {
  if (headers.size === 0) return reply;
  const own = new Set(
    Object.keys(reply.headers).map((name) => name.toLowerCase()),
  );
  const merged: Record<string, string> = {};
  for (const [lower, [name, value]] of headers) {
    if (own.has(lower)) continue;
    if (exchange.hasHeader?.(name) === true) continue;
    merged[name] = value;
  }
  return new Reply(reply.status, reply.body, {
    ...merged,
    ...reply.headers,
  });
}

/** A header name: an HTTP token (RFC 9110). */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value can't hold, as Node.js refuses it: controls (tab aside) and characters above U+00FF. */
const BAD_VALUE = /[^\t\x20-\x7e\x80-\xff]/;
/** Headers that describe the body's framing: only the engine sets them. */
const FRAMING = new Set(['content-length', 'transfer-encoding']);

/**
 * Throw for a header the engine would refuse, so it fails where it was set
 * (and is answered like any error there) rather than as the response goes
 * out; and for the framing headers, which `setHeader` would put on every
 * response whatever its body.
 */
export function checkHeader(name: string, value: string): void {
  if (!HEADER_NAME.test(name)) {
    throw new TypeError(`Invalid header name: ${JSON.stringify(name)}.`);
  }
  if (FRAMING.has(name.toLowerCase())) {
    throw new TypeError(
      `call.setHeader can't set ${name}: the engine sets it for each body.`,
    );
  }
  if (typeof value !== 'string' || BAD_VALUE.test(value)) {
    throw new TypeError(`Invalid value for the header ${name}.`);
  }
}

/**
 * Check the input the route declares, path parameters first, then the
 * query, then the body, and return the call the handler gets: `call`, with
 * what the schemas returned as `input`.
 */
async function checkInput<Req, Res>(
  call: AnyCall<Req, Res>,
  input: RouteInput,
): Promise<AnyCall<Req, Res>> {
  if (
    input.params === undefined &&
    input.query === undefined &&
    input.body === undefined
  ) {
    return call;
  }
  const checked: Record<string, unknown> = {};
  if (input.params !== undefined) {
    checked.params = await validate(
      call.params,
      input.params,
      'The path parameters are invalid.',
      [],
    );
  }
  if (input.query !== undefined) {
    checked.query = await call.readQuery(input.query);
  }
  if (input.body !== undefined) {
    checked.body = await call.readBody(input.body);
  }
  // A copy with every member, getters included, so spreading it keeps them.
  return Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(call),
      input: { value: Object.freeze(checked), enumerable: true },
    },
  ) as AnyCall<Req, Res>;
}

/**
 * A returned `HttpError` is thrown, so it answers as one thrown would
 * rather than being sent as a body.
 */
function thrownIfError(value: unknown): unknown {
  if (value instanceof HttpError) throw value;
  return value;
}

/**
 * A short name for a thrown value, for trace lines: its class, such as
 * `NotFound` or `TypeError`, and an `HttpError`'s status.
 */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return `a thrown ${typeof error}`;
  // A name set on the error (AbortError) wins over its class's; a plain
  // `Error` name says less than the class, such as `class NotFound extends Error`.
  const name =
    error.name !== 'Error' ? error.name : error.constructor.name || error.name;
  return error instanceof HttpError ? `${name} ${String(error.status)}` : name;
}

/**
 * Whether `error` is the reason `call.signal` aborted with, as `fetch` and
 * `throwIfAborted()` reject: the request was cut short by the client.
 */
function cancelled(error: unknown, state: CallState): boolean {
  const signal = state.signal;
  return signal !== undefined && signal.aborted && error === signal.reason;
}

/** Run `work` and return what it returns, or `undefined` if it throws. */
function safely<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}

/** `call.rawBody`: the engine's bytes, or an `ApplicationError` when it kept none. */
async function readRawBody<Req, Res>(
  exchange: EngineExchange<Req, Res>,
): Promise<Uint8Array> {
  const bytes = await exchange.readRawBody?.();
  if (bytes === undefined) {
    throw new ApplicationError(
      exchange.readRawBody === undefined
        ? 'call.rawBody: this engine gives no raw request bodies.'
        : "call.rawBody: the engine didn't keep this request's body bytes (see its docs on raw bodies).",
    );
  }
  return bytes;
}
