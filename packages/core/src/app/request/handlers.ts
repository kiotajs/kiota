import type {
  HttpEngine,
  RequestOf,
  ResponseOf,
} from '../../engine/contract.js';
import type { Params } from '../../http/params.js';
import type { Call, CallInput, CallOf } from './call.js';
import type { ServiceRef } from './service.js';

/**
 * Handles a request. What `handle` returns is sent as the response (by the
 * engine): a value, or `reply(status, body)` to set the status. Returning
 * nothing (`undefined`) answers `204 No Content`, unless the handler
 * already responded itself through `call.response`; one that responds
 * later (a file, a callback) returns `respondsItself`, so nothing is sent for
 * it. Throw an `HttpError` to answer with an error; returning one answers
 * the same way.
 *
 * A route can take one as an object, or as a service: `service(UserHandler)`
 * resolves it from each request's scope. It is also what an interceptor's
 * `next` is.
 */
export type Handler<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
  R = unknown,
> = HandlerOf<RequestOf<E>, ResponseOf<E>, P, In, R>;

/** `Handler` by the engine's request and response types (see `CallOf`). */
export interface HandlerOf<
  Req = unknown,
  Res = unknown,
  P extends object = Params,
  In extends CallInput = CallInput,
  R = unknown,
> {
  handle(call: CallOf<Req, Res, P, In>): R;
}

/**
 * Wraps handlers, such as to log, time or authenticate requests. Call
 * `next.handle(call)` to go on to the next interceptor and finally the
 * handler, and return what it resolves to (or something else to replace
 * it). Not calling it skips the handler: respond yourself, or return a value
 * to send. `next` runs the rest once; a second call rejects with
 * `ApplicationError`. The handlers after it get the call passed in.
 *
 * `next` is a plain `Handler`, so a test can call `intercept` with
 * `{ handle: () => 'stub' }`. Routes take one as an object, or as a
 * service: `service(Auth)`.
 */
export type Interceptor<E extends HttpEngine = HttpEngine> = InterceptorOf<
  RequestOf<E>,
  ResponseOf<E>
>;

/** `Interceptor` by the engine's request and response types (see `CallOf`). */
export interface InterceptorOf<Req = unknown, Res = unknown> {
  intercept(call: CallOf<Req, Res>, next: HandlerOf<Req, Res>): unknown;
}

/** A handler as a function: `Handler.handle` on its own. */
export type HandlerFunction<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
  R = unknown,
> = (call: Call<E, P, In>) => R;

/** An interceptor as a function: `Interceptor.intercept` on its own. */
export type InterceptorFunction<E extends HttpEngine = HttpEngine> = (
  call: Call<E>,
  next: Handler<E>,
) => unknown;

/**
 * What a route takes as its handler: a function, which is called; a
 * `Handler` object, whose `handle` is called; or `service(key)`, a
 * `Handler` resolved from each request's scope.
 */
export type HandlerLike<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
  R = unknown,
> =
  | HandlerFunction<E, P, In, R>
  | Handler<E, P, In, R>
  | ServiceRef<Handler<E, P, In, R>>;

/**
 * What `intercept` takes: a function, which is called; an `Interceptor`
 * object, whose `intercept` is called; or `service(key)`, an `Interceptor`
 * resolved from each request's scope.
 */
export type InterceptorLike<E extends HttpEngine = HttpEngine> =
  InterceptorFunction<E> | Interceptor<E> | ServiceRef<Interceptor<E>>;

/**
 * Turns an error a handler, an interceptor or a service threw into a
 * response, as handlers do: what it returns is sent. It can throw an
 * `HttpError` to answer with that instead. Its call is the one the request
 * started with, so its `input` is empty.
 */
export type ExceptionHandler<
  Err = unknown,
  E extends HttpEngine = HttpEngine,
> = (error: Err, call: Call<E>) => unknown;

/** How a request ended, for `onResponse` hooks. */
export interface ResponseInfo {
  /**
   * The status sent, or `undefined` when nothing in the app answered an
   * error. The server's own error handling has its turn after the hooks,
   * and without any it is a `500`, or a cut connection when the response
   * had begun.
   */
  readonly status: number | undefined;
  /**
   * What a handler, an interceptor or a service threw, whether an exception
   * handler or `HttpError` answered it or not. Absent when nothing threw.
   */
  readonly error?: unknown;
  /** Milliseconds from the start of the request's handling until it was answered. */
  readonly duration: number;
}

/**
 * Runs once each request is answered, such as to log or measure it: with
 * the call (its scope still open) and how it ended. The call is the one
 * the request started with, so its `input` is empty.
 */
export type ResponseHook<E extends HttpEngine = HttpEngine> = (
  call: Call<E>,
  info: ResponseInfo,
) => unknown;
