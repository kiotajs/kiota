import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  inject,
  respondsItself,
  type Call,
  type InterceptorFunction,
  type Handler as KiotaHandler,
} from '@kiotajs/core';
import { toClientHttpError } from '@kiotajs/core/engine';
import { ExpressRequestKey, ExpressResponseKey } from './engine.js';

/**
 * Express middleware as an interceptor, to put it on a group or a route
 * rather than on the whole Express app: `admin.intercept(middleware(cors()))`,
 * or a route's `interceptors` option. It runs in the interceptor's place, with
 * the route's `req` and `res`:
 *
 * - `next()` goes on to the next interceptor and the handler;
 * - `next(error)`, a throw or a rejected promise is an error of the route,
 *   answered by the app's exception handlers, or as Problem Details for an
 *   `HttpError`, like any other. An Express-style client error, one with a
 *   `4xx` `status` or `statusCode` (such as `express.json()`'s for a
 *   malformed body), becomes an `HttpError` with that status, its message
 *   as `detail` only when marked `expose`, its string `headers` and the
 *   error as `cause`: so a catch-all `.exception(Error, 500)` doesn't turn
 *   it into a `500`;
 * - answering without calling `next` (such as a rate limiter's `429`)
 *   answers the request: the handler doesn't run, and nothing more is sent.
 *   Once the client is gone, neither the middleware nor the handler runs.
 *
 * Several middleware run in the order given, as in `app.use(a, b)`.
 * `next('route')` and `next('router')` skip routes, which an interceptor
 * can't do, so they are errors.
 */
export function middleware(
  ...handlers: readonly RequestHandler[]
): InterceptorFunction {
  if (handlers.length === 0) {
    throw new TypeError('middleware() needs at least one middleware.');
  }
  for (const handler of handlers) {
    if (typeof handler !== 'function') {
      throw new TypeError('middleware() takes Express middleware functions.');
    }
  }
  return inject(
    [ExpressRequestKey, ExpressResponseKey],
    (request, response, call: Call, next: KiotaHandler) =>
      run(handlers, 0, request, response, () => next.handle(call)),
  );
}

function run(
  handlers: readonly RequestHandler[],
  index: number,
  request: Request,
  response: Response,
  next: () => unknown,
): Promise<unknown> {
  const handler = handlers[index];
  if (handler === undefined) return Promise.resolve(next());
  // The client left, or the request is answered: a middleware that answers
  // it would never be seen to.
  if (response.destroyed || response.writableFinished) {
    return Promise.resolve(respondsItself);
  }
  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      response.off('finish', answered);
      response.off('close', answered);
      finish();
    };
    // The middleware answered the request itself.
    const answered = () => {
      settle(() => {
        resolve(respondsItself);
      });
    };
    const proceed: NextFunction = (error?: unknown) => {
      settle(() => {
        if (error === 'route' || error === 'router') {
          reject(
            new TypeError(
              `next('${error}') skips routes, which middleware() can't do.`,
            ),
          );
        } else if (error !== undefined && error !== null) {
          // Passed on as given, as Express passes it to its error handlers.
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          reject(toClientHttpError(error) ?? error);
        } else {
          run(handlers, index + 1, request, response, next).then(
            resolve,
            reject,
          );
        }
      });
    };
    response.once('finish', answered);
    response.once('close', answered);
    try {
      const result: unknown = handler(request, response, proceed);
      // Express 5 passes a rejected promise to `next`; so does this.
      if (isPromise(result)) {
        result.then(undefined, (error: unknown) => {
          proceed(error ?? new Error('Middleware rejected'));
        });
      }
    } catch (error) {
      proceed(error ?? new Error('Middleware threw'));
    }
  });
}

function isPromise(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
