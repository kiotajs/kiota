import { Container } from '../di/index.js';
import type { Client } from '../http/client.js';
import type { Params } from '../http/params.js';
import type { ResponseHeaders } from '../http/reply.js';
import { RequestLogger, RequestLoggerKey, consoleLogger } from '../app/log.js';
import type { Logger } from '../app/log.js';
import {
  CallKey,
  makeCall,
  type Call,
  type CallFields,
  type CallInput,
} from '../app/request/call.js';
import type { RouteInfo } from '../app/request/contract.js';
import { sentBytes, sentValue } from './body.js';

/** Options for `testCall`. */
export interface TestCallOptions<
  P extends object = Params,
  In extends CallInput = CallInput,
> {
  /** `call.method`. Defaults to `GET`. */
  readonly method?: string;
  /** `call.path`, without a query string. Defaults to `/`. */
  readonly path?: string;
  /**
   * `call.params`: `{ id: '7' }`. Defaults to none. The call's `params`
   * take its type, so the call fits a handler typed for its route, such as
   * `Call<{ params: { id: string } }>`.
   */
  readonly params?: P;
  /** `call.query`: `'page=2'`, `{ page: '2' }` or a `URLSearchParams`. Defaults to none. */
  readonly query?: ConstructorParameters<typeof URLSearchParams>[0];
  /** `call.headers`: `{ 'x-user': 'ada' }` or a `Headers`. Defaults to none. */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  /**
   * `call.client`, the members that matter to the code under test. The
   * others default to `127.0.0.1`, `http` and the `host` in `headers`.
   */
  readonly client?: Partial<Client>;
  /** The body `call.readBody` checks, as the JSON value it is sent as: a `Date` in it arrives as a string. */
  readonly body?: unknown;
  /**
   * The bytes `call.readRawBody` returns: bytes, or a string as UTF-8. Defaults
   * to `body` as a client would send it: a string or bytes as they are, any
   * other value as JSON text, none when there is no body.
   */
  readonly rawBody?: Uint8Array | string;
  /**
   * `call.signal`: abort it to test how the code under test handles a
   * client that goes away. Defaults to a signal that never aborts.
   */
  readonly signal?: AbortSignal;
  /**
   * `call.input`: what the route's input schemas would have returned, such
   * as `{ body: { name: 'Ada' } }`, for a handler that reads them. The call
   * takes its type, so it fits a handler typed for its route. Defaults to
   * none.
   */
  readonly input?: In;
  /** `call.route`: the route, such as one of `app.routes()`. Defaults to `undefined`, as for a request no route matches. */
  readonly route?: RouteInfo;
  /**
   * The container the call's scope is made from: register the services, or
   * test doubles, that the code under test resolves from `call.scope`.
   * Defaults to an empty one.
   */
  readonly container?: Container;
  /**
   * The logger under `call.log`, with the fields `addLogFields` adds, such
   * as a `testLogger()` to check what the code under test logs. Defaults to
   * `consoleLogger()`, the app's default.
   */
  readonly log?: Logger;
}

/** A `Call` made by `testCall`, that disposes its scope when disposed. */
export interface TestCall<T extends CallFields = CallFields>
  extends Call<T>, AsyncDisposable {
  /** The headers `setHeader` and `appendHeader` gave so far, by the name last given for each. */
  readonly responseHeaders: ResponseHeaders;
  /** Dispose the call's scope, and its container when `testCall` made it. Idempotent. */
  dispose(): Promise<void>;
}

/**
 * A call to hand a handler or an interceptor in a unit test, without an app
 * or an engine: `await handler.handle(testCall({ params: { id: '7' } }))`.
 * Its scope comes from `options.container`. `method`, `path`, `params`,
 * `query` and `headers` are what the call reports of the request. The
 * call is made as the app makes one: `readBody` checks `body` as a request's
 * is checked, answering an invalid one with the same `HttpError` 400, and
 * `setHeader` refuses what the app refuses. Route schemas aren't run: give
 * what they would have returned as `input`.
 *
 * Give the scope what else the code takes from it, such as the engine's
 * request: `call.scope.value(ExpressRequestKey, request)`. Dispose the call
 * (`call.dispose()`, or `await using`) to dispose its scope, and the
 * container too when `testCall` made it.
 */
export function testCall<
  P extends object = Params,
  const In extends CallInput = CallInput,
>(options: TestCallOptions<P, In> = {}): TestCall<{ params: P; input: In }> {
  const container = options.container ?? new Container();
  const scope = container.createScope();
  const dispose = async (): Promise<void> => {
    await scope.dispose();
    if (options.container === undefined) await container.dispose();
  };
  const log = new RequestLogger(options.log ?? consoleLogger());
  const requestHeaders = new Headers(options.headers);
  const { call, headers } = makeCall(
    {
      method: options.method ?? 'GET',
      path: options.path ?? '/',
      params: options.params ?? {},
      query: new URLSearchParams(options.query),
      headers: requestHeaders,
      client: Object.freeze({
        address: '127.0.0.1',
        protocol: 'http',
        host: requestHeaders.get('host') ?? undefined,
        ...options.client,
      }),
      signal: options.signal ?? new AbortController().signal,
      readBody: () => sentValue(options.body),
      readRawBody: () => sentBytes(options.rawBody ?? options.body),
    },
    scope,
    log,
    options.route,
    options.input && Object.freeze({ ...options.input }),
  );
  scope.value(RequestLoggerKey, log).value(CallKey, call);
  return Object.defineProperties(call, {
    responseHeaders: {
      get: () => headers.toHeaders(),
      enumerable: true,
    },
    dispose: { value: dispose, enumerable: true },
    [Symbol.asyncDispose]: { value: dispose },
  }) as TestCall<{ params: P; input: In }>;
}
