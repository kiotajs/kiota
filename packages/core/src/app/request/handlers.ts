import type { Call, CallFields } from './call.js';
import type { ServiceRef } from './service.js';

/**
 * Handles a request. What `handle` returns is sent as the response (by the
 * engine): a value, or `reply(status, body)` to set the status. Returning
 * nothing (`undefined`) answers `204 No Content`, unless the handler
 * already responded itself through the engine's response; one that responds
 * later (a file, a callback) returns `respondsItself`, so nothing is sent for
 * it. Throw an `HttpError` to answer with an error; returning one answers
 * the same way.
 *
 * A route can take one as an object, or as a service: `service(UserHandler)`
 * resolves it from each request's scope. It is also what an interceptor's
 * `next` is.
 *
 * `T` names what it reads of the route (see `CallFields`), such as
 * `Handler<{ params: { id: string } }>`.
 */
export interface Handler<T extends CallFields = CallFields, R = unknown> {
  handle(call: Call<T>): R;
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
export interface Interceptor {
  intercept(call: Call, next: Handler): unknown;
}

/** A handler as a function: `Handler.handle` on its own. */
export type HandlerFunction<T extends CallFields = CallFields, R = unknown> = (
  call: Call<T>,
) => R;

/** An interceptor as a function: `Interceptor.intercept` on its own. */
export type InterceptorFunction = (call: Call, next: Handler) => unknown;

/**
 * What a route takes as its handler: a function, which is called; a
 * `Handler` object, whose `handle` is called; or `service(key)`, a
 * `Handler` resolved from each request's scope.
 */
export type HandlerLike<T extends CallFields = CallFields, R = unknown> =
  HandlerFunction<T, R> | Handler<T, R> | ServiceRef<Handler<T, R>>;

/**
 * What `intercept` takes: a function, which is called; an `Interceptor`
 * object, whose `intercept` is called; or `service(key)`, an `Interceptor`
 * resolved from each request's scope.
 */
export type InterceptorLike =
  InterceptorFunction | Interceptor | ServiceRef<Interceptor>;

/**
 * Turns an error a handler, an interceptor or a service threw into a
 * response, as handlers do: what it returns is sent. It can throw an
 * `HttpError` to answer with that instead. Its call is the one the request
 * started with, so its `input` is empty.
 */
export type ExceptionHandler<Err = unknown> = (
  error: Err,
  call: Call,
) => unknown;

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
export type ResponseHook = (call: Call, info: ResponseInfo) => unknown;
