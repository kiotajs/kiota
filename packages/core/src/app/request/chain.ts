import { isPromiseLike } from '../../di/guards.js';
import { ApplicationError } from '../../errors.js';
import { readQuery } from '../../http/request.js';
import { validate } from '../../http/schema.js';
import { withInput, type Call } from './call.js';
import type { RouteInfo, RouteInputSchemas } from './contract.js';
import type { ExceptionHandlers } from './exceptions.js';
import type { Handler, HandlerLike, InterceptorLike } from './handlers.js';
import type { RequestRun } from './run.js';
import { ServiceRef } from './service.js';

/** What a route (or the 404) is made of, as the app gives it to `prepareRoute`. */
export interface RouteSetup {
  readonly handler: HandlerLike;
  readonly interceptors: readonly InterceptorLike[];
  /** What `app.routes()` lists for it; `undefined` for the 404. */
  readonly info: RouteInfo | undefined;
  /** The largest body it reads, in bytes. */
  readonly bodyLimit: number;
  /** The exception handlers that apply, nearest (the route's innermost group) first, the app's last. */
  readonly exceptions: readonly ExceptionHandlers[];
}

/**
 * Runs the interceptors and the handler for one call: what is to be sent, or
 * a promise of it. Without a promise for each step, a handler that answers
 * at once has its response out at once.
 */
type Chain = (call: Call, run: RequestRun) => unknown;

/** A route (or the 404) as requests run it, its chain built once. */
export interface PreparedRoute {
  readonly chain: Chain;
  readonly info: RouteInfo | undefined;
  readonly bodyLimit: number;
  readonly exceptions: readonly ExceptionHandlers[];
}

/**
 * What runs one route (or the 404), its interceptors and handler turned
 * into one chain now, so a request only runs it: the shape of each (a
 * function, an object, `service(key)`) is told apart once.
 */
export function prepareRoute({
  handler,
  interceptors,
  info,
  bodyLimit,
  exceptions,
}: RouteSetup): PreparedRoute {
  const handle = asHandler(handler);
  // Only interceptors could have changed the call, or passed on another.
  const untouched = interceptors.length === 0;
  const checks = info !== undefined && hasInput(info) ? info : undefined;
  const last: Chain =
    checks === undefined
      ? (call, run) => {
          const value = handle(call);
          return isPromiseLike(value)
            ? settled(value, run)
            : run.handled(value);
        }
      : async (call, run) =>
          run.handled(await handle(await checkInput(call, checks, untouched)));
  const chain = interceptors.reduceRight<Chain>(
    (inner, interceptor) => around(asInterceptor(interceptor), inner),
    last,
  );
  return { chain, info, bodyLimit, exceptions };
}

async function settled(
  value: PromiseLike<unknown>,
  run: RequestRun,
): Promise<unknown> {
  return run.handled(await value);
}

/** `inner` with `intercept` around it. */
function around(
  intercept: (call: Call, next: Handler) => unknown,
  inner: Chain,
): Chain {
  return async (call, run) => {
    let called = false;
    const next: Handler = {
      // Always a promise, whether the handler answers at once or later.
      handle: async (passed: Call | undefined) => {
        if (called) {
          throw new ApplicationError(
            'An interceptor called next.handle() twice.',
          );
        }
        called = true;
        // A plain JavaScript caller may leave the call out, as with next().
        return await inner(passed ?? call, run);
      },
    };
    return run.returned(await intercept(call, next));
  };
}

/** Whether a route declares a schema for any of its input. */
function hasInput({ params, query, body }: RouteInputSchemas): boolean {
  return params !== undefined || query !== undefined || body !== undefined;
}

/**
 * Check the input the route declares, path parameters first, then the
 * query, then the body, and return the call the handler gets: `call`, with
 * what the schemas returned as `input`. For `untouched`, see `withInput`.
 */
async function checkInput(
  call: Call,
  input: RouteInputSchemas,
  untouched: boolean,
): Promise<Call> {
  const checked: Record<string, unknown> = {};
  if (input.params !== undefined) {
    checked.params = await validate(
      call.params,
      input.params,
      'The path parameters are invalid.',
    );
  }
  if (input.query !== undefined) {
    checked.query = await readQuery(call, input.query);
  }
  if (input.body !== undefined) {
    checked.body = await call.readBody(input.body);
  }
  return withInput(call, Object.freeze(checked), untouched);
}

/** `handler` as a function of the call, whatever its shape. */
function asHandler(handler: HandlerLike): (call: Call) => unknown {
  if (handler instanceof ServiceRef) {
    const { key } = handler;
    return (call) => call.scope.get(key).handle(call);
  }
  if (typeof handler === 'function') return handler;
  return (call) => handler.handle(call);
}

/** `interceptor` as a function of the call and `next`, whatever its shape. */
function asInterceptor(
  interceptor: InterceptorLike,
): (call: Call, next: Handler) => unknown {
  if (interceptor instanceof ServiceRef) {
    const { key } = interceptor;
    return (call, next) => call.scope.get(key).intercept(call, next);
  }
  if (typeof interceptor === 'function') return interceptor;
  return (call, next) => interceptor.intercept(call, next);
}
