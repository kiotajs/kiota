import { isPromiseLike } from '../../di/guards.js';
import type { Container, Scope } from '../../di/index.js';
import type { HttpExchange, HttpEngine } from '../../engine/contract.js';
import { ApplicationError } from '../../errors.js';
import type { TrustedProxies } from '../../http/client.js';
import { encode } from '../../http/encode.js';
import { HttpError } from '../../http/problem.js';
import { Reply, isReply, respondsItself } from '../../http/reply.js';
import {
  closeStream,
  closeUnread,
  holdError,
  isReadable,
  isStream,
} from '../../http/stream.js';
import {
  RequestLoggerKey,
  RequestLogger,
  levelEnabled,
  type Logger,
} from '../log.js';
import { CallKey, makeCall, type Call } from './call.js';
import type { PreparedRoute } from './chain.js';
import type { ExceptionHandlers } from './exceptions.js';
import type {
  ExceptionHandler,
  ResponseHook,
  ResponseInfo,
} from './handlers.js';
import type { CallHeaders } from './headers.js';
import {
  ResponseValidationError,
  withDeclaredType,
  type ResponseChecker,
} from './responses.js';
import type { RequestSource } from './source.js';

/** What the requests of one app share. */
export interface RequestContext {
  readonly engine: Pick<HttpEngine, 'requestKey' | 'responseKey'>;
  readonly container: Container;
  readonly onResponse: readonly ResponseHook[];
  readonly log: Logger;
  readonly responses: ResponseChecker;
  readonly proxies: TrustedProxies;
}

/** Writes a trace line about one request, when tracing is on. */
type Trace = ((message: string, error?: unknown) => void) | undefined;

type AnyExceptionHandler = ExceptionHandler<never>;

/**
 * Answer one request with `route`: open its scope (holding the request and
 * response), run its interceptors and handler, map errors through its
 * exception handlers, have the engine send the result, and run the response
 * hooks. Rejects with an error nothing answered.
 */
export async function runRequest(
  context: RequestContext,
  route: PreparedRoute,
  exchange: HttpExchange,
  source: RequestSource,
): Promise<void> {
  const { container, engine } = context;
  const log = new RequestLogger(context.log);
  const scope = container
    .createScope()
    .value(engine.requestKey, exchange.request)
    .value(engine.responseKey, exchange.response)
    .value(RequestLoggerKey, log);
  try {
    await new RequestRun(context, route, exchange, source, scope, log).finish();
  } catch (error) {
    await rethrow(error, scope);
  }
  await scope.dispose();
}

/** Throw `error` once `scope` is disposed, along with what that throws. Apart, since `using` is slow for each request. */
async function rethrow(error: unknown, scope: Scope): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- It is disposed.
  await using _ = scope;
  throw error;
}

/** One request on its way through the app: what each step of answering it shares. */
export class RequestRun {
  readonly #context: RequestContext;
  readonly #route: PreparedRoute;
  readonly #exchange: HttpExchange;
  readonly #source: RequestSource;
  readonly #call: Call;
  readonly #headers: CallHeaders;
  readonly #started = performance.now();
  readonly #trace: Trace;
  /** The streams that were returned, to close those never sent. */
  #streams: Set<object> | undefined;
  /** The handler's body as its schema returned it, and the status it was checked for. */
  #checked: { readonly status: number; readonly body: unknown } | undefined;
  /** What was thrown, answered or not. */
  #thrown: { readonly error: unknown } | undefined;

  constructor(
    context: RequestContext,
    route: PreparedRoute,
    exchange: HttpExchange,
    source: RequestSource,
    scope: Scope,
    log: RequestLogger,
  ) {
    this.#context = context;
    this.#route = route;
    this.#exchange = exchange;
    this.#source = source;
    const { call, headers } = makeCall(source, scope, log, route.info);
    scope.value(CallKey, call);
    this.#call = call;
    this.#headers = headers;
    // Checked once per request: when trace is off, no message is built.
    this.#trace = tracer(call);
  }

  /** Answer the request, then run the response hooks. */
  async finish(): Promise<void> {
    const { info } = this.#route;
    this.#trace?.(
      info === undefined
        ? 'matched no route'
        : `matched route ${info.method} ${info.path}`,
    );
    try {
      try {
        await this.#answer();
      } finally {
        // While the scope is open: a stream may read through its services.
        this.#streams?.forEach(closeUnread);
      }
    } catch (error) {
      await this.#leave(error);
      return;
    }
    // A handler that responds itself may still be sending: wait, so hooks
    // see the final status and the scope outlives the response.
    await this.#exchange.finished();
    const { status } = this.#exchange;
    this.#logFault(status);
    this.#trace?.(
      `responded ${String(status)} in ${this.#elapsed().toFixed(1)}ms`,
    );
    if (this.#context.onResponse.length > 0) {
      await this.#notify({ status, ...this.#thrown });
    }
  }

  /**
   * What an interceptor returned. A returned `HttpError` is thrown, so it
   * answers as one thrown would rather than being sent as a body.
   */
  returned(value: unknown): unknown {
    const kept = thrownIfError(value);
    this.#keepStream(kept);
    return kept;
  }

  /**
   * What the handler returned, checked against the route's `responses`:
   * inside the chain, so interceptors see a mismatch as the handler's error
   * (a transaction interceptor rolls back).
   */
  handled(value: unknown): unknown {
    const kept = this.returned(value);
    return this.#hasSchemas ? this.#checkHandled(kept) : kept;
  }

  async #checkHandled(value: unknown): Promise<unknown> {
    const checked = await this.#checkResponse(value);
    this.#checked = { status: this.#statusOf(checked), body: bodyOf(checked) };
    return checked;
  }

  /** Whether the route says what it responds, for its responses to be checked. */
  get #hasSchemas(): boolean {
    return this.#route.info?.responses !== undefined;
  }

  /**
   * Run the interceptors and the handler, map what they throw, and send the
   * result.
   */
  async #answer(): Promise<void> {
    let value: unknown;
    try {
      value = this.#route.chain(this.#call, this);
      if (isPromiseLike(value)) value = await value;
      if (this.#hasSchemas) value = await this.#recheck(value);
      this.#assertSendable(value);
    } catch (error) {
      this.#thrown = { error };
      // Too late to answer: the response is cut.
      if (this.#exchange.headersSent) throw error;
      value = await this.#recover(error);
      this.#assertSendable(value);
    }
    await this.#send(value);
  }

  /** `value`, checked unless it is what `handled` checked: an interceptor may have answered with another body, or status. */
  async #recheck(value: unknown): Promise<unknown> {
    const checked = this.#checked;
    if (
      checked !== undefined &&
      checked.body === bodyOf(value) &&
      checked.status === this.#statusOf(value)
    ) {
      return value;
    }
    return this.#checkResponse(value);
  }

  /** Send `value`, what the request is answered with, unless the handler responds itself. */
  async #send(value: unknown): Promise<void> {
    const exchange = this.#exchange;
    if (value === respondsItself) return;
    this.#keepStream(value);
    // Answered through the engine's response already: nothing more is sent.
    if (exchange.headersSent) return;
    const reply = this.#headers.applyTo(this.#replyOf(value), exchange);
    const status = this.#statusOf(reply);
    const type = exchange.header('content-type');
    const responses = this.#route.info?.responses;
    const encoded = encode(
      responses === undefined
        ? reply
        : withDeclaredType(reply, status, responses, type !== undefined),
      {
        status,
        head: exchange.method === 'HEAD',
        type: typeof type === 'object' ? type[0] : type,
      },
    );
    // Left out, as for `HEAD`.
    if (encoded.body === undefined && isStream(reply.body)) {
      closeStream(reply.body);
    }
    await exchange.send(encoded);
  }

  /** `value` as a reply. Nothing at all says so, with a 204, unless the handler set a status. */
  #replyOf(value: unknown): Reply {
    if (isReply(value)) return value;
    const empty = value === undefined && this.#exchange.status === 200;
    return new Reply(empty ? 204 : undefined, value);
  }

  /**
   * The response for `error`, from its exception handler or as an
   * `HttpError`; rethrows the rest. An exception handler that throws
   * another error has it mapped too, by a handler not used yet. One that
   * returns nothing and sends nothing hasn't answered: the error is handled
   * as if it had no handler. A plain value answering an `HttpError` is sent
   * with the error's status. A mismatch in what an exception handler
   * returns replaces the error that was thrown: it is what the answer
   * reports.
   */
  async #recover(
    error: unknown,
    used = new Set<AnyExceptionHandler>(),
  ): Promise<unknown> {
    const handler = findHandler(this.#route.exceptions, error, used);
    if (handler !== undefined) {
      used.add(handler);
      this.#trace?.(
        `${describe(error)} passed to its exception handler`,
        error,
      );
      let value: unknown;
      try {
        value = thrownIfError(await handler(error as never, this.#call));
        if (
          value !== undefined &&
          value !== respondsItself &&
          error instanceof HttpError &&
          !isReply(value)
        ) {
          value = new Reply(error.status, value);
        }
        value = await this.#checkResponse(value);
      } catch (next) {
        if (next instanceof ResponseValidationError) {
          this.#thrown = { error: next };
        }
        this.#trace?.(`the exception handler threw ${describe(next)}`, next);
        return this.#recover(next, used);
      }
      if (value !== undefined) return value;
      // It responded itself through the engine's response.
      if (this.#exchange.headersSent) return undefined;
    }
    if (error instanceof HttpError) {
      this.#trace?.(`${describe(error)} answered with its own response`, error);
      return error.toReply();
    }
    throw error;
  }

  /**
   * End a request nothing answered. When the client is gone, there is nobody
   * to answer and nothing to report; otherwise rethrow, for the server's
   * error handling, and at the end the dispatcher's `fail`.
   */
  async #leave(error: unknown): Promise<void> {
    if (this.#source.wasCutBy(error)) {
      this.#trace?.(
        'the client went away; the request ended unanswered',
        error,
      );
      await this.#notify({ status: undefined, error });
      return;
    }
    this.#trace?.(`${describe(error)} not answered`, error);
    await this.#notify({ status: undefined, error }, error);
    throw error;
  }

  /**
   * Log an error answered with a server error status, such as by
   * `exception(Error, 500)`: it is still a fault to look into. One thrown as
   * an `HttpError` was meant as the answer, and one that is `call.signal`'s
   * reason was the client leaving.
   */
  #logFault(status: number): void {
    if (this.#thrown === undefined || status < 500) return;
    const { error } = this.#thrown;
    if (error instanceof HttpError || this.#source.wasCutBy(error)) return;
    this.#call.log.error({ err: error }, 'A request failed');
  }

  /**
   * Run the response hooks, in the order added. A failing one doesn't stop
   * the others; its error is thrown after them, with `unanswered` (the
   * request's own error) first when there is one.
   */
  async #notify(
    outcome: Omit<ResponseInfo, 'duration'>,
    ...unanswered: unknown[]
  ): Promise<void> {
    const { onResponse } = this.#context;
    if (onResponse.length === 0) return;
    const info: ResponseInfo = { ...outcome, duration: this.#elapsed() };
    const errors: unknown[] = [];
    for (const hook of onResponse) {
      try {
        await hook(this.#call, info);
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
  async #checkResponse(value: unknown): Promise<unknown> {
    const { info } = this.#route;
    if (info?.responses === undefined) return value;
    if (value === undefined || value === respondsItself) return value;
    // Answered through the engine's response already: the value is never sent.
    if (this.#exchange.headersSent) return value;
    return this.#context.responses.check(
      value,
      this.#statusOf(value),
      info.responses,
      `${info.method} ${info.path}`,
      this.#call,
    );
  }

  /**
   * Throw if `value`, about to be sent, is a stream to write to, such as what
   * `file.pipe(response)` returns: it can't be read, and JSON of it would be
   * its internal state. A handler that responded already may return anything,
   * such as Express's `response`.
   */
  #assertSendable(value: unknown): void {
    const body = bodyOf(value);
    if (!isStream(body) || isReadable(body)) return;
    if (this.#exchange.headersSent) return;
    throw new ApplicationError(
      "A stream that can't be read was returned as a response. Return the readable stream itself, or return `respondsItself` after piping it to the engine's response.",
    );
  }

  /** Remember the readable stream `value` sends, if it does. */
  #keepStream(value: unknown): void {
    const body = bodyOf(value);
    if (!isStream(body) || !isReadable(body)) return;
    if (this.#streams?.has(body)) return;
    holdError(body);
    if (!(body instanceof Blob)) (this.#streams ??= new Set()).add(body);
  }

  /** The status `value` is sent with. */
  #statusOf(value: unknown): number {
    const own = isReply(value) ? value.status : undefined;
    return own ?? this.#exchange.status;
  }

  #elapsed(): number {
    return performance.now() - this.#started;
  }
}

/**
 * A `Trace` prefixing each line with the request, or none when trace is
 * off. Tracing is best effort: a logger (or a request view) that throws
 * never changes how the request is answered.
 */
function tracer(call: Call): Trace {
  const { log } = call;
  if (!safely(() => levelEnabled(log, 'trace'))) return undefined;
  return (message, error) => {
    safely(() => {
      const line = `${call.method} ${call.path}: ${message}`;
      if (error === undefined) log.trace(line);
      else log.trace({ err: error }, line);
    });
  };
}

/**
 * The handler for `error` from the nearest of `levels` that has one not
 * `used` yet (by an earlier attempt to answer the request).
 */
function findHandler(
  levels: readonly ExceptionHandlers[],
  error: unknown,
  used: ReadonlySet<AnyExceptionHandler>,
): AnyExceptionHandler | undefined {
  for (const level of levels) {
    const handler = level.find(error, used);
    if (handler !== undefined) return handler;
  }
  return undefined;
}

function thrownIfError(value: unknown): unknown {
  if (value instanceof HttpError) throw value;
  return value;
}

/** The body `value` sends. */
function bodyOf(value: unknown): unknown {
  return isReply(value) ? value.body : value;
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

/** Run `work` and return what it returns, or `undefined` if it throws. */
function safely<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}
