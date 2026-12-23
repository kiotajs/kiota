import {
  Container,
  consoleLogger,
  type Call,
  type CallInput,
  type HttpEngine,
  type Logger,
  type Params,
  type ResponseHeaders,
} from '@kiotajs/core';
import {
  createCall,
  type RequestOf,
  type ResponseOf,
} from '@kiotajs/core/engine';
import { parsedBody, rawBytes } from './bytes.js';

export interface TestCallOptions<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
> {
  /** The request the handler sees, such as `{ params: { id: '7' } } as Request`. Defaults to `{}`. */
  readonly request?: RequestOf<E>;
  /** The response the handler sees. Defaults to `{}`. */
  readonly response?: ResponseOf<E>;
  /** `call.method`. Defaults to `GET`. */
  readonly method?: string;
  /** `call.path`, without a query string. Defaults to `/`. */
  readonly path?: string;
  /**
   * `call.params`: `{ id: '7' }`. Defaults to none.
   * The call's `params` take its type, so the call fits a handler typed for
   * its route, such as `Call<HttpEngine, { readonly id: string }>`.
   */
  readonly params?: P;
  /** `call.query`: `'page=2'`, `{ page: '2' }` or a `URLSearchParams`. Defaults to none. */
  readonly query?: ConstructorParameters<typeof URLSearchParams>[0];
  /** `call.headers`: `{ 'x-user': 'ada' }` or a `Headers`. Defaults to none. */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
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
export interface TestCall<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
>
  extends Call<E, P, In>, AsyncDisposable {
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
 * call is built by the core's own `createCall`, as the app builds one:
 * `readBody` checks `body` as a request's is checked, answering an invalid
 * one with the same `HttpError` 400, and `setHeader` refuses what the app
 * refuses. Route schemas aren't run: give what they would have returned
 * as `input`.
 * Type the engine, `testCall<ExpressEngine>({ request })`, for a handler
 * written for it. Dispose the call (`call.dispose()`, or `await using`) to
 * dispose its scope, and the container too when `testCall` made it.
 */
export function testCall<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  const In extends CallInput = CallInput,
>(options: TestCallOptions<E, P, In> = {}): TestCall<E, P, In> {
  const container = options.container ?? new Container();
  const scope = container.createScope();
  const view = {
    method: options.method ?? 'GET',
    path: options.path ?? '/',
    params: (options.params ?? {}) as Readonly<Record<string, string>>,
    query: new URLSearchParams(options.query),
    headers: new Headers(options.headers),
  };
  const dispose = async (): Promise<void> => {
    await scope.dispose();
    if (options.container === undefined) await container.dispose();
  };
  const made = createCall<RequestOf<E>, ResponseOf<E>, P, In>(
    {
      request: options.request ?? ({} as RequestOf<E>),
      response: options.response ?? ({} as ResponseOf<E>),
      readRequest: () => view,
      readBody: () => parsedBody(options.body),
      readRawBody: () => rawBytes(options.rawBody, options.body),
      signal: () => options.signal ?? new AbortController().signal,
    },
    {
      scope,
      log: options.log ?? consoleLogger(),
      ...(options.input === undefined ? {} : { input: options.input }),
    },
  );
  // A copy with every member, getters included, so spreading it keeps them.
  return Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(made.call),
      responseHeaders: {
        get: () => made.headers(),
        enumerable: true,
      },
      dispose: { value: dispose, enumerable: true },
      [Symbol.asyncDispose]: { value: dispose },
    },
  ) as TestCall<E, P, In>;
}
