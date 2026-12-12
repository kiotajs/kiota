import {
  Container,
  readParam,
  readQuery,
  validateBody,
  type Call,
  type Params,
  type Schema,
} from '@kiotajs/core';

/** Options for `testCall`. */
export interface TestCallOptions<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
> {
  /** The request the handler sees, such as `{ params: { id: '7' } } as Request`. Defaults to `{}`. */
  readonly request?: Req;
  /** The response the handler sees. Defaults to `{}`. */
  readonly response?: Res;
  /** `call.method`. Defaults to `GET`. */
  readonly method?: string;
  /** `call.path`, without a query string. Defaults to `/`. */
  readonly path?: string;
  /**
   * `call.params`, what `call.param` reads: `{ id: '7' }`. Defaults to none.
   * The call's `params` take its type, so the call fits a handler typed for
   * its route, such as `Call<unknown, unknown, { readonly id: string }>`.
   */
  readonly params?: P;
  /** `call.query`: `'page=2'`, `{ page: '2' }` or a `URLSearchParams`. Defaults to none. */
  readonly query?: ConstructorParameters<typeof URLSearchParams>[0];
  /** `call.headers`: `{ 'x-user': 'ada' }` or a `Headers`. Defaults to none. */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  /** The body `call.receive` validates, as the engine would have parsed it. */
  readonly body?: unknown;
  /**
   * The container the call's scope is made from: register the services, or
   * test doubles, that the code under test resolves from `call.scope`.
   * Defaults to an empty one.
   */
  readonly container?: Container;
}

/** A `Call` made by `testCall`, that disposes its scope when disposed. */
export interface TestCall<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
>
  extends Call<Req, Res, P>, AsyncDisposable {}

/**
 * A call to hand a handler or an interceptor in a unit test, without an app
 * or an engine: `await handler.handle(testCall({ request }))`. Its scope
 * comes from `options.container`, and `receive` validates `options.body`
 * as a request would, answering an invalid one with the same `HttpError`
 * 400. `method`, `path`, `params`, `query` and `headers` are what the
 * call reports of the request, and `param` and `parseQuery` check
 * `params` and `query` as a request would. Dispose it (`await using`) to dispose its scope, and the
 * container too when `testCall` made it.
 */
export function testCall<
  Req = unknown,
  Res = unknown,
  P extends Params = Params,
>(options: TestCallOptions<Req, Res, P> = {}): TestCall<Req, Res, P> {
  const container = options.container ?? new Container();
  const scope = container.createScope();
  const view = {
    method: options.method ?? 'GET',
    path: options.path ?? '/',
    params: options.params ?? ({} as P),
    query: new URLSearchParams(options.query),
    headers: new Headers(options.headers),
  };
  return {
    ...view,
    request: options.request ?? ({} as Req),
    response: options.response ?? ({} as Res),
    scope,
    receive: (schema) => validateBody(options.body, schema),
    param: ((name: string, schema?: Schema<unknown>) =>
      readParam(view, name, schema)) as TestCall<Req, Res, P>['param'],
    parseQuery: (schema) => readQuery(view, schema),
    [Symbol.asyncDispose]: async () => {
      await scope.dispose();
      if (options.container === undefined) await container.dispose();
    },
  };
}
