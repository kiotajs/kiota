import type { Container } from '../../di/index.js';
import { makeCall } from './call.js';
import type { CallState } from './call.js';
import type { CallHeaders } from './headers.js';
import { validate } from '../http/schema.js';
import type { EngineExchange, HttpEngine } from '../engine.js';
import { ApplicationError } from '../errors.js';
import type { ExceptionHandlers } from './exceptions.js';
import { HttpError, Reply, isReply, respondsItself } from '../http/reply.js';
import {
  RequestLog,
  RequestLogger,
  levelEnabled,
  type Logger,
} from '../log.js';
import {
  closeUnread,
  holdError,
  isReadable,
  isStream,
} from '../http/stream.js';
import { readQuery } from '../http/request.js';
import {
  ResponseValidationError,
  withDeclaredType,
  type ResponseChecker,
} from './responses.js';
import { ServiceRef } from './service.js';
import type { Call } from './call.js';
import type {
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
  Handler,
  ResponseHook,
  ResponseInfo,
} from './handlers.js';
import type { RouteContract, RouteInputSchemas } from './contract.js';

/** A call on an engine whose request and response are `Req` and `Res`. */
type AnyCall<Req, Res> = Call<HttpEngine<Req, Res>>;

/** What a route (or the 404) is made of, as the app hands it to `RequestPipeline.prepare`. */
export interface RouteSetup<Req, Res> {
  readonly handler: HandlerLike<HttpEngine<Req, Res>>;
  readonly interceptors: readonly InterceptorLike<HttpEngine<Req, Res>>[];
  /** The route's contract; empty for the 404. */
  readonly input: RouteInputSchemas | RouteContract;
  /** The exception handlers that apply, nearest (the route's innermost group) first, the app's last. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/** What one request leaves on its way through the chain. */
interface RequestState {
  /** The streams that were returned, to close those never sent. */
  readonly streams: Set<object>;
  /** The handler's body as its schema returned it, and the status it was checked for. */
  checked?: { readonly status: number; readonly body: unknown };
}

/** Runs the interceptors and the handler for one call: what is to be sent. */
type Chain<Req, Res> = (
  call: AnyCall<Req, Res>,
  exchange: EngineExchange<Req, Res>,
  requestState: RequestState,
) => Promise<unknown>;

/** What the pipeline runs for one route (or the 404), its chain built once. */
export interface PreparedRoute<Req, Res> {
  readonly chain: Chain<Req, Res>;
  readonly input: RouteInputSchemas | RouteContract;
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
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

  /**
   * What runs one route (or the 404), its interceptors and handler
   * turned into one chain now, so a request only runs it: the shape
   * of each (a function, an object, `service(key)`) is told apart once.
   */
  prepare(setup: RouteSetup<Req, Res>): PreparedRoute<Req, Res> {
    const handle = asHandler(setup.handler);
    const { input } = setup;
    const last: Chain<Req, Res> = async (call, exchange, requestState) => {
      const checked = await checkInput(call, input);
      const value = thrownIfError(await handle(checked));
      keepStream(value, requestState.streams);
      // Inside the chain, so interceptors see a mismatch as the handler's
      // error (a transaction interceptor rolls back).
      const sent = await this.#checkResponse(value, exchange, input);
      requestState.checked = {
        status: statusOf(sent, exchange),
        body: bodyOf(sent),
      };
      return sent;
    };
    const chain = setup.interceptors.reduceRight<Chain<Req, Res>>(
      (inner, interceptor) => {
        const intercept = asInterceptor(interceptor);
        return async (call, exchange, requestState) => {
          let called = false;
          const next: Handler<HttpEngine<Req, Res>> = {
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
              return inner(passed ?? call, exchange, requestState);
            },
          };
          const value = thrownIfError(await intercept(call, next));
          keepStream(value, requestState.streams);
          return value;
        };
      },
      last,
    );
    return { chain, input, exceptions: setup.exceptions };
  }

  async handle(
    route: PreparedRoute<Req, Res>,
    exchange: EngineExchange<Req, Res>,
  ): Promise<void> {
    const { input } = route;
    const log = new RequestLogger(this.#log);
    await using scope = this.#container
      .createScope()
      .value(this.#engine.requestKey, exchange.request)
      .value(this.#engine.responseKey, exchange.response)
      .value(RequestLog, log);
    const { call, headers, state } = makeCall(exchange, scope, log);
    const started = performance.now();
    // Checked once per request: when trace is off, no message is built.
    const trace = this.#tracer(call);
    trace?.(
      'method' in input
        ? `matched route ${input.method} ${input.path}`
        : 'matched no route',
    );
    const thrown: { error?: unknown } = {};
    const requestState: RequestState = { streams: new Set() };
    try {
      try {
        await this.#answer(
          route,
          exchange,
          call,
          headers,
          thrown,
          trace,
          requestState,
        );
      } finally {
        // While the scope is open: a stream may read through its services.
        requestState.streams.forEach(closeUnread);
      }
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
    route: PreparedRoute<Req, Res>,
    exchange: EngineExchange<Req, Res>,
    call: AnyCall<Req, Res>,
    headers: CallHeaders,
    thrown: { error?: unknown },
    trace: Trace,
    requestState: RequestState,
  ): Promise<void> {
    let value: unknown;
    try {
      value = await route.chain(call, exchange, requestState);
      // An interceptor may have answered with another body, or status.
      const { checked } = requestState;
      if (
        checked === undefined ||
        checked.body !== bodyOf(value) ||
        checked.status !== statusOf(value, exchange)
      ) {
        value = await this.#checkResponse(value, exchange, route.input);
      }
      assertSendable(value, exchange);
    } catch (error) {
      thrown.error = error;
      // Too late to answer: the engine cuts the response.
      if (exchange.headersSent()) throw error;
      value = await this.#recover(error, call, route, exchange, thrown, trace);
      assertSendable(value, exchange);
    }
    // The handler responds itself, later.
    if (value === respondsItself) return;
    if (value === undefined) {
      // It responded itself already, or has nothing to send: say so, rather
      // than leave the client waiting. A status it set is kept.
      if (exchange.headersSent()) return;
      const status = exchange.statusCode() === 200 ? 204 : undefined;
      await exchange.respond(
        headers.applyTo(new Reply(status, undefined), exchange),
      );
      return;
    }
    let reply = headers.applyTo(
      isReply(value) ? value : new Reply(undefined, value),
      exchange,
    );
    const status = statusOf(reply, exchange);
    if (BODILESS.has(status)) {
      keepStream(reply, requestState.streams);
      reply = new Reply(reply.status, undefined, reply.headers);
    }
    const { input } = route;
    await exchange.respond(
      'method' in input
        ? withDeclaredType(
            reply,
            status,
            input.responses,
            hasHeader(reply, exchange, 'content-type'),
          )
        : reply,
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
   * Check what is about to be sent against the route's `responses` schema
   * for its status, and return what to send (the schema's output, when the
   * body passes).
   */
  async #checkResponse(
    value: unknown,
    exchange: EngineExchange<Req, Res>,
    input: RouteInputSchemas | RouteContract,
  ): Promise<unknown> {
    if (!('method' in input)) return value;
    if (value === undefined || value === respondsItself) return value;
    // Answered through `call.response` already: the value is never sent.
    if (exchange.headersSent()) return value;
    return this.#responses.check(
      value,
      statusOf(value, exchange),
      input.responses,
      `${input.method} ${input.path}`,
    );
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
    route: PreparedRoute<Req, Res>,
    exchange: EngineExchange<Req, Res>,
    thrown: { error?: unknown },
    trace: Trace,
    used = new Set<ExceptionHandler<never, HttpEngine<Req, Res>>>(),
  ): Promise<unknown> {
    const handler = findHandler(route.exceptions, error, used);
    if (handler !== undefined) {
      used.add(handler);
      trace?.(`${describe(error)} passed to its exception handler`, error);
      let value: unknown;
      try {
        value = thrownIfError(await handler(error as never, call));
        if (
          value !== undefined &&
          value !== respondsItself &&
          error instanceof HttpError &&
          !isReply(value)
        ) {
          value = new Reply(error.status, value);
        }
        value = await this.#checkResponse(value, exchange, route.input);
      } catch (next) {
        if (next instanceof ResponseValidationError) thrown.error = next;
        trace?.(`the exception handler threw ${describe(next)}`, next);
        return this.#recover(next, call, route, exchange, thrown, trace, used);
      }
      if (value !== undefined) return value;
      // It responded itself through `call.response`.
      if (exchange.headersSent()) return undefined;
    }
    if (error instanceof HttpError) {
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
    const handler = level.find(error, used);
    if (handler !== undefined) return handler;
  }
  return undefined;
}

/**
 * Check the input the route declares, path parameters first, then the
 * query, then the body, and return the call the handler gets: `call`, with
 * what the schemas returned as `input`.
 */
async function checkInput<Req, Res>(
  call: AnyCall<Req, Res>,
  input: RouteInputSchemas,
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
    checked.query = await readQuery(call, input.query);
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

/** `handler` as a function of the call, whatever its shape. */
function asHandler<Req, Res>(
  handler: HandlerLike<HttpEngine<Req, Res>>,
): (call: AnyCall<Req, Res>) => unknown {
  if (handler instanceof ServiceRef) {
    const { key } = handler;
    return (call) => call.scope.get(key).handle(call);
  }
  if (typeof handler === 'function') return handler;
  return (call) => handler.handle(call);
}

/** `interceptor` as a function of the call and `next`, whatever its shape. */
function asInterceptor<Req, Res>(
  interceptor: InterceptorLike<HttpEngine<Req, Res>>,
): (call: AnyCall<Req, Res>, next: Handler<HttpEngine<Req, Res>>) => unknown {
  if (interceptor instanceof ServiceRef) {
    const { key } = interceptor;
    return (call, next) => call.scope.get(key).intercept(call, next);
  }
  if (typeof interceptor === 'function') return interceptor;
  return (call, next) => interceptor.intercept(call, next);
}

/**
 * A returned `HttpError` is thrown, so it answers as one thrown would
 * rather than being sent as a body.
 */
function thrownIfError(value: unknown): unknown {
  if (value instanceof HttpError) throw value;
  return value;
}

/** The body `value` sends. */
function bodyOf(value: unknown): unknown {
  return isReply(value) ? value.body : value;
}

/** The statuses whose responses HTTP gives no body: what a handler returned with one isn't sent. */
const BODILESS: ReadonlySet<number> = new Set([204, 205, 304]);

/** The status `value` is sent with. */
function statusOf<Req, Res>(
  value: unknown,
  exchange: EngineExchange<Req, Res>,
): number {
  return (isReply(value) ? value.status : undefined) ?? exchange.statusCode();
}

/** Whether `reply`, or the engine's response already, has the header `name` (in lower case). */
function hasHeader<Req, Res>(
  reply: Reply,
  exchange: EngineExchange<Req, Res>,
  name: string,
): boolean {
  return (
    Object.keys(reply.headers).some((own) => own.toLowerCase() === name) ||
    exchange.getHeader?.(name) !== undefined
  );
}

/** Add the readable stream `value` sends, if it does, to `streams`. */
function keepStream(value: unknown, streams: Set<object>): void {
  const body = bodyOf(value);
  if (!isStream(body) || !isReadable(body) || streams.has(body)) return;
  holdError(body);
  if (!(body instanceof Blob)) streams.add(body);
}

/**
 * Throw if `value`, about to be sent, is a stream to write to, such as what
 * `file.pipe(response)` returns: it can't be read, and JSON of it would be
 * its internal state. A handler that responded already may return anything,
 * such as Express's `response`.
 */
function assertSendable<Req, Res>(
  value: unknown,
  exchange: EngineExchange<Req, Res>,
): void {
  const body = bodyOf(value);
  if (!isStream(body) || isReadable(body) || exchange.headersSent()) return;
  throw new ApplicationError(
    "A stream that can't be read was returned as a response. Return the readable stream itself, or return `respondsItself` after piping it to call.response.",
  );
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
