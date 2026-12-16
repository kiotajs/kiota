import type { NextFunction, RequestHandler } from 'express';
import {
  HttpError,
  responded,
  type Call,
  type InterceptorFunction,
  type RequestHandler as KiotaHandler,
} from '@kiotajs/core';
import type { ExpressEngine } from './engine.js';

/**
 * Express middleware as an interceptor, to put it on a group or a route
 * rather than on the whole Express app: `admin.intercept(middleware(cors()))`,
 * or a route's `intercept` option. It runs in the interceptor's place, with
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
 *
 * Several middleware run in the order given, as in `app.use(a, b)`.
 * `next('route')` and `next('router')` skip routes, which an interceptor
 * can't do, so they are errors.
 */
export function middleware(
  ...handlers: readonly RequestHandler[]
): InterceptorFunction<ExpressEngine> {
  if (handlers.length === 0) {
    throw new TypeError('middleware() needs at least one middleware.');
  }
  for (const handler of handlers) {
    if (typeof handler !== 'function') {
      throw new TypeError('middleware() takes Express middleware functions.');
    }
  }
  return (call, next) => run(handlers, 0, call, next);
}

function run(
  handlers: readonly RequestHandler[],
  index: number,
  call: Call<ExpressEngine>,
  next: KiotaHandler<ExpressEngine>,
): Promise<unknown> {
  const handler = handlers[index];
  if (handler === undefined) return Promise.resolve(next.handle(call));
  const { request, response } = call;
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
        resolve(responded);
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
          reject(clientError(error) ?? error);
        } else {
          run(handlers, index + 1, call, next).then(resolve, reject);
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

/**
 * `error` as an `HttpError` when it is an Express-style client error (a
 * `4xx` `status` or `statusCode`), as `ExpressEngine` answers those;
 * otherwise `undefined`.
 */
function clientError(error: unknown): HttpError | undefined {
  if (
    error instanceof HttpError ||
    typeof error !== 'object' ||
    error === null
  ) {
    return undefined;
  }
  const { status, statusCode, expose, message, headers } = error as {
    status?: unknown;
    statusCode?: unknown;
    expose?: unknown;
    message?: unknown;
    headers?: unknown;
  };
  const given = typeof status === 'number' ? status : statusCode;
  if (
    typeof given !== 'number' ||
    !Number.isInteger(given) ||
    given < 400 ||
    given > 499
  ) {
    return undefined;
  }
  const strings: Record<string, string> = {};
  if (typeof headers === 'object' && headers !== null) {
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value === 'string') strings[name] = value;
    }
  }
  return new HttpError(
    given,
    expose === true && typeof message === 'string' ? message : undefined,
    { cause: error, headers: strings },
  );
}
