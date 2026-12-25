import type { HttpEngine } from '../../engine/contract.js';
import { ApplicationError } from '../../errors.js';
import { readQuery } from '../../http/request.js';
import { validate } from '../../http/schema.js';
import type { Call } from './call.js';
import type { RouteContract, RouteInputSchemas } from './contract.js';
import type { ExceptionHandlers } from './exceptions.js';
import type { Handler, HandlerLike, InterceptorLike } from './handlers.js';
import type { RequestRun } from './run.js';
import { ServiceRef } from './service.js';

/** A call on an engine whose request and response are `Req` and `Res`. */
export type AnyCall<Req, Res> = Call<HttpEngine<Req, Res>>;

/** What a route (or the 404) is made of, as the app gives it to `prepareRoute`. */
export interface RouteSetup<Req, Res> {
  readonly handler: HandlerLike<HttpEngine<Req, Res>>;
  readonly interceptors: readonly InterceptorLike<HttpEngine<Req, Res>>[];
  /** The route's contract; empty for the 404. */
  readonly input: RouteInputSchemas | RouteContract;
  /** The largest body it reads, in bytes. */
  readonly bodyLimit: number;
  /** The exception handlers that apply, nearest (the route's innermost group) first, the app's last. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/** Runs the interceptors and the handler for one call: what is to be sent. */
export type Chain<Req, Res> = (
  call: AnyCall<Req, Res>,
  run: RequestRun<Req, Res>,
) => Promise<unknown>;

/** A route (or the 404) as requests run it, its chain built once. */
export interface PreparedRoute<Req, Res> {
  readonly chain: Chain<Req, Res>;
  readonly input: RouteInputSchemas | RouteContract;
  readonly bodyLimit: number;
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/**
 * What runs one route (or the 404), its interceptors and handler turned
 * into one chain now, so a request only runs it: the shape of each (a
 * function, an object, `service(key)`) is told apart once.
 */
export function prepareRoute<Req, Res>({
  handler,
  interceptors,
  input,
  bodyLimit,
  exceptions,
}: RouteSetup<Req, Res>): PreparedRoute<Req, Res> {
  const handle = asHandler(handler);
  const last: Chain<Req, Res> = async (call, run) =>
    run.handled(await handle(await checkInput(call, input)));
  const chain = interceptors.reduceRight<Chain<Req, Res>>(
    (inner, interceptor) => around(asInterceptor(interceptor), inner),
    last,
  );
  return { chain, input, bodyLimit, exceptions };
}

/** `inner` with `intercept` around it. */
function around<Req, Res>(
  intercept: (
    call: AnyCall<Req, Res>,
    next: Handler<HttpEngine<Req, Res>>,
  ) => unknown,
  inner: Chain<Req, Res>,
): Chain<Req, Res> {
  return async (call, run) => {
    let called = false;
    const next: Handler<HttpEngine<Req, Res>> = {
      handle: (passed: AnyCall<Req, Res> | undefined) => {
        if (called) {
          return Promise.reject(
            new ApplicationError('An interceptor called next.handle() twice.'),
          );
        }
        called = true;
        // A plain JavaScript caller may leave the call out, as with next().
        return inner(passed ?? call, run);
      },
    };
    return run.returned(await intercept(call, next));
  };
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
