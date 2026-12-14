import type { Container, Scope } from '../di/index.js';
import { validate, validateBody, type Schema } from './schema.js';
import type { HttpEngine } from './engine.js';
import { ApplicationError } from './errors.js';
import type { ExceptionHandlers } from './exceptions.js';
import { HttpError, Reply, isReply, responded } from './http.js';
import { levelEnabled, type Logger } from './log.js';
import { readParam, readQuery, type RequestView } from './request.js';
import { ResponseValidationError, type ResponseChecker } from './responses.js';
import { ServiceRef } from './service.js';
import type {
  Call,
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
  RequestHandler,
  ResponseHook,
  ResponseInfo,
  RouteInfo,
  RouteInput,
} from './types.js';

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
  readonly #exceptions: ExceptionHandlers<Req, Res>;
  readonly #onResponse: readonly ResponseHook<Req, Res>[];
  readonly #log: Logger;
  readonly #responses: ResponseChecker;

  constructor(
    engine: HttpEngine<Req, Res>,
    container: Container,
    exceptions: ExceptionHandlers<Req, Res>,
    onResponse: readonly ResponseHook<Req, Res>[],
    log: Logger,
    responses: ResponseChecker,
  ) {
    this.#responses = responses;
    this.#engine = engine;
    this.#container = container;
    this.#exceptions = exceptions;
    this.#onResponse = onResponse;
    this.#log = log;
  }

  async handle(
    handler: HandlerLike<Req, Res>,
    interceptors: readonly InterceptorLike<Req, Res>[],
    request: Req,
    response: Res,
    input: RouteInput | RouteInfo = {},
  ): Promise<void> {
    await using scope = this.#container
      .createScope()
      .value(this.#engine.request, request)
      .value(this.#engine.response, response);
    const call = this.#call(request, response, scope, input);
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
      await this.#answer(handler, interceptors, call, thrown, input, trace);
    } catch (error) {
      // Not answered: the engine reports the error its own way.
      trace?.(`${describe(error)} not answered; left to the engine`, error);
      await this.#notify(call, { status: undefined, error }, started, error);
      throw error;
    }
    // A handler that responds itself may still be sending: wait, so hooks
    // see the final status and the scope outlives the response.
    await this.#engine.finished(response);
    const status = this.#engine.statusCode(response);
    // An error answered with a server error status, such as by
    // `exception(Error, 500)`, is still a fault to look into. One thrown as
    // an `HttpError` was meant as the answer.
    if (
      'error' in thrown &&
      !(thrown.error instanceof HttpError) &&
      status >= 500
    ) {
      this.#log.error('A request failed:', thrown.error);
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
  #tracer(call: Call<Req, Res>): Trace {
    const log = this.#log;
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
    handler: HandlerLike<Req, Res>,
    interceptors: readonly InterceptorLike<Req, Res>[],
    call: Call<Req, Res>,
    thrown: { error?: unknown },
    input: RouteInput | RouteInfo,
    trace: Trace,
  ): Promise<void> {
    const { scope, response } = call;
    const run = async (
      index: number,
      current: Call<Req, Res>,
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
        return this.#checkResponse(value, current, input);
      }
      let called = false;
      const next: RequestHandler<Req, Res> = {
        handle: (passed: Call<Req, Res> | undefined) => {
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
      if (this.#engine.headersSent(response)) throw error;
      value = await this.#recover(error, call, input, thrown, trace);
    }
    // The handler responds itself, later.
    if (value === responded) return;
    if (value === undefined) {
      // It responded itself already, or has nothing to send: say so, rather
      // than leave the client waiting. A status it set is kept.
      if (this.#engine.headersSent(response)) return;
      const status =
        this.#engine.statusCode(response) === 200 ? 204 : undefined;
      await this.#engine.respond(response, new Reply(status, undefined));
      return;
    }
    await this.#engine.respond(
      response,
      isReply(value) ? value : new Reply(undefined, value),
    );
  }

  /**
   * Run the response hooks, in the order added. A failing one doesn't stop
   * the others; its error is thrown after them, with `unanswered` (the
   * request's own error) first when there is one.
   */
  async #notify(
    call: Call<Req, Res>,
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
    call: Call<Req, Res>,
    input: RouteInput | RouteInfo,
  ): Promise<unknown> {
    if (!this.#responses.enabled || !('method' in input)) return value;
    if (value === undefined || value === responded) return value;
    // Answered through `call.response` already: the value is never sent.
    if (this.#engine.headersSent(call.response)) return value;
    const status =
      (isReply(value) ? value.status : undefined) ??
      this.#engine.statusCode(call.response);
    return this.#responses.check(
      value,
      status,
      input.responses,
      `${input.method} ${input.path}`,
    );
  }

  /** The call for one request; it asks the engine about the request only when read. */
  #call(
    request: Req,
    response: Res,
    scope: Scope,
    input: RouteInput,
  ): Call<Req, Res> {
    const engine = this.#engine;
    let body: Promise<unknown> | undefined;
    let checkedBody: Promise<unknown> | undefined;
    let checkedQuery: Promise<unknown> | undefined;
    let view: RequestView | undefined;
    const read = (): RequestView => (view ??= engine.readRequest(request));
    return {
      request,
      response,
      scope,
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
      receive: (async (schema?: Schema<unknown>) => {
        body ??= Promise.resolve(engine.readBody(request));
        if (schema !== undefined) return validateBody(await body, schema);
        const declared = declaredSchema(input, 'body', 'receive');
        checkedBody ??= body.then((value) => validateBody(value, declared));
        return checkedBody;
      }) as Call<Req, Res>['receive'],
      param: ((name: string, schema?: Schema<unknown>) =>
        readParam(read(), name, schema)) as Call<Req, Res>['param'],
      parseQuery: (async (schema?: Schema<unknown>) => {
        if (schema !== undefined) return readQuery(read(), schema);
        const declared = declaredSchema(input, 'query', 'parseQuery');
        checkedQuery ??= readQuery(read(), declared);
        return checkedQuery;
      }) as Call<Req, Res>['parseQuery'],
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
    call: Call<Req, Res>,
    input: RouteInput | RouteInfo,
    thrown: { error?: unknown },
    trace: Trace,
    used = new Set<ExceptionHandler<never, Req, Res>>(),
  ): Promise<unknown> {
    const handler = this.#exceptions.find(error);
    if (handler !== undefined && !used.has(handler)) {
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
        value = await this.#checkResponse(value, call, input);
      } catch (next) {
        if (next instanceof ResponseValidationError) thrown.error = next;
        trace?.(`the exception handler threw ${describe(next)}`, next);
        return this.#recover(next, call, input, thrown, trace, used);
      }
      if (value !== undefined) return value;
      // It responded itself through `call.response`.
      if (this.#engine.headersSent(call.response)) return undefined;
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

/** The schema `input` declares under `name`, or an error for `method()` without one. */
function declaredSchema(
  input: RouteInput,
  name: 'body' | 'query',
  method: string,
): Schema<unknown> {
  const schema = input[name];
  if (schema === undefined) {
    throw new ApplicationError(
      `call.${method}() needs a schema: pass one, or declare ${name} in the route's options.`,
    );
  }
  return schema;
}

/**
 * Check the input the route declares, path parameters first, then the
 * query, then the body, and return the call the handler gets: `call`, with
 * the checked parameters as `params` when the route declares them.
 */
async function checkInput<Req, Res>(
  call: Call<Req, Res>,
  input: RouteInput,
): Promise<Call<Req, Res>> {
  let checked = call;
  if (input.params !== undefined) {
    const params = await validate(
      call.params,
      input.params,
      'The path parameters are invalid.',
      [],
    );
    // A copy with every member, getters included, so spreading it keeps them.
    checked = Object.defineProperties(
      {},
      {
        ...Object.getOwnPropertyDescriptors(call),
        params: { value: params, enumerable: true },
      },
    ) as Call<Req, Res>;
  }
  // Without a schema, each reads the one the route declares.
  if (input.query !== undefined) await (call.parseQuery as () => unknown)();
  if (input.body !== undefined) await (call.receive as () => unknown)();
  return checked;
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

/** Run `work` and return what it returns, or `undefined` if it throws. */
function safely<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}
