import {
  ApplicationError,
  Container,
  RequestLog,
  consoleLogger,
  withLogFields,
  readParam,
  readQuery,
  validateBody,
  type Call,
  type LogFields,
  type Logger,
  type Params,
  type RequestView,
  type RouteInput,
  type Schema,
} from '@kiotajs/core';
import { rawBytes } from './bytes.js';

/** The schema `input` declares under `name`, as the app finds it for `method()`. */
function declared(
  input: RouteInput | undefined,
  name: 'body' | 'query',
  method: string,
): Schema<unknown> {
  const schema = input?.[name];
  if (schema === undefined) {
    throw new ApplicationError(
      `call.${method}() needs a schema: pass one, or declare ${name} in the route's options.`,
    );
  }
  return schema;
}

/** A header name: an HTTP token (RFC 9110). */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value can't hold, as Node.js refuses it. */
const BAD_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

/** Throw where the app's `call.setHeader` would (a copy of its check). */
function checkHeader(name: string, value: string): void {
  if (!HEADER_NAME.test(name)) {
    throw new TypeError(`Invalid header name: ${JSON.stringify(name)}.`);
  }
  const lower = name.toLowerCase();
  if (lower === 'content-length' || lower === 'transfer-encoding') {
    throw new TypeError(
      `call.setHeader can't set ${name}: the engine sets it for each body.`,
    );
  }
  if (typeof value !== 'string' || BAD_VALUE.test(value)) {
    throw new TypeError(`Invalid value for the header ${name}.`);
  }
}

/** Options for `testCall`. */
export interface TestCallOptions<
  Req = unknown,
  Res = unknown,
  P extends object = Params,
  I extends RouteInput = RouteInput,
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
   * For a route that declares a `params` schema, pass what the schema
   * returns, such as `{ id: 7 }`.
   */
  readonly params?: P;
  /** `call.query`: `'page=2'`, `{ page: '2' }` or a `URLSearchParams`. Defaults to none. */
  readonly query?: ConstructorParameters<typeof URLSearchParams>[0];
  /** `call.headers`: `{ 'x-user': 'ada' }` or a `Headers`. Defaults to none. */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  /** The body `call.receive` validates, as the engine would have parsed it. */
  readonly body?: unknown;
  /**
   * The bytes `call.rawBody` returns: bytes, or a string as UTF-8. Defaults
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
   * The input schemas of the route under test, as in its options, so that
   * `receive()` and `parseQuery()` with no argument check `body` and
   * `query` against them, as a request would. `params` is not checked:
   * pass the checked values as `params`.
   */
  readonly input?: I;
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
  Req = unknown,
  Res = unknown,
  P extends object = Params,
  I extends RouteInput = RouteInput,
>
  extends Call<Req, Res, P, I>, AsyncDisposable {
  /** The headers set with `setHeader` so far, by the name last given for each. */
  readonly responseHeaders: Readonly<Record<string, string>>;
  /** Dispose the call's scope, and its container when `testCall` made it. Idempotent. */
  dispose(): Promise<void>;
}

/**
 * A call to hand a handler or an interceptor in a unit test, without an app
 * or an engine: `await handler.handle(testCall({ request }))`. Its scope
 * comes from `options.container`, and `receive` validates `options.body`
 * as a request would, answering an invalid one with the same `HttpError`
 * 400. `method`, `path`, `params`, `query` and `headers` are what the
 * call reports of the request, and `param` and `parseQuery` check
 * `params` and `query` as a request would. Dispose it (`call.dispose()`, or `await using`) to dispose
 * its scope, and the container too when `testCall` made it.
 */
export function testCall<
  Req = unknown,
  Res = unknown,
  P extends object = Params,
  const I extends RouteInput = RouteInput,
>(options: TestCallOptions<Req, Res, P, I> = {}): TestCall<Req, Res, P, I> {
  const container = options.container ?? new Container();
  const scope = container.createScope();
  const view = {
    method: options.method ?? 'GET',
    path: options.path ?? '/',
    params: options.params ?? ({} as P),
    query: new URLSearchParams(options.query),
    headers: new Headers(options.headers),
  };
  const dispose = async (): Promise<void> => {
    await scope.dispose();
    if (options.container === undefined) await container.dispose();
  };
  // What `param` and `parseQuery` read, as from a request.
  const request = view as RequestView;
  const base = options.log ?? consoleLogger();
  let raw: Promise<Uint8Array> | undefined;
  let fields: LogFields = {};
  let current = base;
  // One object, so one taken before `addLogFields` writes the fields too.
  const plain: Logger = {
    trace: (message, ...data) => {
      current.trace(message, ...data);
    },
    debug: (message, ...data) => {
      current.debug(message, ...data);
    },
    info: (message, ...data) => {
      current.info(message, ...data);
    },
    warn: (message, ...data) => {
      current.warn(message, ...data);
    },
    error: (message, ...data) => {
      current.error(message, ...data);
    },
    isLevelEnabled: (level) => current.isLevelEnabled?.(level) ?? true,
  };
  const log: Logger = {
    ...plain,
    // Through `log`, so the child writes fields added later too.
    child: (more) => withLogFields(plain, more),
  };
  scope.value(RequestLog, log);
  const headers = new Map<string, readonly [string, string]>();
  return {
    ...view,
    request: options.request ?? ({} as Req),
    response: options.response ?? ({} as Res),
    scope,
    log,
    signal: options.signal ?? new AbortController().signal,
    addLogFields: (more) => {
      fields = { ...fields, ...more };
      current = withLogFields(base, fields);
    },
    setHeader: (name, value) => {
      checkHeader(name, value);
      headers.set(name.toLowerCase(), [name, value]);
    },
    get responseHeaders() {
      return Object.fromEntries(headers.values());
    },
    receive: (async (schema?: Schema<unknown>) =>
      validateBody(
        options.body,
        schema ?? declared(options.input, 'body', 'receive'),
      )) as TestCall<Req, Res, P, I>['receive'],
    // One read per call, as a request's: the same bytes every time.
    rawBody: () =>
      (raw ??= Promise.resolve(rawBytes(options.rawBody, options.body))),
    param: ((name: string, schema?: Schema<unknown>) =>
      readParam(request, name, schema)) as TestCall<Req, Res, P, I>['param'],
    parseQuery: (async (schema?: Schema<unknown>) =>
      readQuery(
        request,
        schema ?? declared(options.input, 'query', 'parseQuery'),
      )) as TestCall<Req, Res, P, I>['parseQuery'],
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
}
