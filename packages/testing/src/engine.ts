import type {
  EngineExchange,
  EngineRoute,
  HttpEngine,
  HttpMethod,
  ListenAddress,
  ListenOptions,
  StopOptions,
  Reply,
  RequestView,
} from '@kiotajs/core';
import { Token } from '@kiotajs/core';
import { rawBytes } from './bytes.js';

/** A request as the test engine hands it to the application. */
export interface TestRequest {
  readonly method: HttpMethod;
  /** The path, without the query string, such as `/users/7`. */
  readonly path: string;
  /** The query string, such as `page=2`. */
  readonly query: URLSearchParams;
  /** The route's path parameters; empty when no route matched. */
  readonly params: Readonly<Record<string, string>>;
  /** The request headers; `get` ignores case. */
  readonly headers: Headers;
  /** The body, as an engine would have parsed it (a JSON value). */
  readonly body: unknown;
  /** The body's bytes, for `call.rawBody`; see `TestEngineRequestOptions.rawBody`. */
  readonly rawBody?: Uint8Array;
  /** What `call.signal` follows; see `TestEngineRequestOptions.signal`. */
  readonly signal?: AbortSignal;
}

/**
 * A response from the test engine. A handler that responds itself sets
 * its fields (and `sent`) through `call.response`.
 */
export interface TestResponse {
  /** Whether a response was sent. */
  sent: boolean;
  /** The status; `200` unless something set another. */
  status: number;
  /** The headers set, by name as given. */
  headers: Record<string, string>;
  /** The body as the handler gave it, not encoded: a value, not text. */
  body: unknown;
}

/** What to send with `TestEngine.call`. */
export interface TestEngineRequestOptions {
  /** The body, as a parsed value (what `call.readBody` checks). */
  readonly body?: unknown;
  /**
   * The body's bytes, for `call.rawBody`: bytes, or a string sent as UTF-8.
   * Defaults to `body` as sent: a string or bytes as they are, any other
   * value as JSON text, none when there is no body.
   */
  readonly rawBody?: Uint8Array | string;
  /** The request headers: `{ 'x-user': 'ada' }` or a `Headers`. */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  /**
   * Abort it to act as a client that goes away: `call.signal` aborts with
   * it, with its reason. The call still resolves once the app is done with
   * the request. Without it, `call.signal` never aborts.
   */
  readonly signal?: AbortSignal;
}

/** The current request, in each request's scope, on a `TestEngine`. */
export const TestEngineRequest = new Token<TestRequest>('TestEngine.Request');
/** The current response, in each request's scope, on a `TestEngine`. */
export const TestEngineResponse = new Token<TestResponse>(
  'TestEngine.Response',
);

type Handle = (
  exchange: EngineExchange<TestRequest, TestResponse>,
) => Promise<void>;

/**
 * An engine that serves an application in memory, without a server or a
 * socket: start the app, then send requests with `call` (or `get`,
 * `post`...). It needs no web framework, so it tests modules written for
 * any engine, and responses keep the handler's value as it was, not
 * encoded.
 *
 * Routes match by method and path, as Express's do: `:name` captures a
 * segment and `*name` the rest of the path, case and one trailing slash
 * are ignored, and a malformed escape (`%E0%A4%A`) is a `400`. There are no
 * automatic `HEAD` or `OPTIONS` responses. An error the app leaves to the
 * engine rejects `call`, so the test sees it.
 *
 * @example
 * const engine = new TestEngine();
 * const app = new Application(engine).install(users);
 * await app.start();
 * const response = await engine.get('/users/7');
 * // { sent: true, status: 200, headers: {}, body: { id: '7', name: 'Ada' } }
 * await app.stop();
 */
export class TestEngine implements HttpEngine<TestRequest, TestResponse> {
  readonly request = TestEngineRequest;
  readonly response = TestEngineResponse;
  readonly #routes: EngineRoute<TestRequest, TestResponse>[] = [];
  /** The calls in flight, each with a function that rejects it. */
  readonly #pending = new Map<Promise<unknown>, (error: Error) => void>();
  #fallback: Handle | undefined;
  #state: 'new' | 'started' | 'stopped' = 'new';

  /** The routes the application added, in order. */
  get routes(): readonly EngineRoute<TestRequest, TestResponse>[] {
    return this.#routes;
  }

  /**
   * Add a route. Throws for path syntax this engine can't match, such as
   * Express's optional `{/:id}` groups or a parameter inside a segment
   * (`/:name.:ext`), so a route never just answers `404` in tests.
   */
  route(route: EngineRoute<TestRequest, TestResponse>): void {
    assertSupported(route.path);
    this.#routes.push(route);
  }

  fallback(handle: Handle): void {
    this.#fallback = handle;
  }

  /**
   * The exchange the application gets for `request` and `response`. A
   * subclass can override it to watch or change what the application
   * reads and sends.
   */
  protected exchange(
    request: TestRequest,
    response: TestResponse,
  ): EngineExchange<TestRequest, TestResponse> {
    return new TestExchange(request, response);
  }

  /** Start serving `call`. Resolves to `options` (or `127.0.0.1:0`); nothing listens. */
  start(options: ListenOptions): Promise<ListenAddress> {
    if (this.#state !== 'new') {
      return Promise.reject(new Error('The test engine already started.'));
    }
    this.#state = 'started';
    return Promise.resolve({
      host: options.host ?? '127.0.0.1',
      port: options.port ?? 0,
    });
  }

  /**
   * Refuse new calls, and resolve once the calls in flight are done. With
   * `options.timeout`, reject the calls still running after that many
   * milliseconds, as a server closes their connections, and resolve then.
   */
  async stop(options: StopOptions = {}): Promise<void> {
    this.#state = 'stopped';
    const settled = Promise.allSettled(this.#pending.keys());
    if (options.timeout === undefined) {
      await settled;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        for (const abort of this.#pending.values()) {
          abort(new Error('The test engine stopped before the call finished.'));
        }
        resolve();
      }, options.timeout);
    });
    await Promise.race([settled, timedOut]);
    clearTimeout(timer);
  }

  /**
   * Send a request to the started application, such as `/users/7?full=1`,
   * and resolve to its response. Rejects with an error the application
   * didn't answer.
   */
  call(
    method: HttpMethod,
    path: string,
    options: TestEngineRequestOptions = {},
  ): Promise<TestResponse> {
    if (this.#state !== 'started') {
      return Promise.reject(
        new Error(
          this.#state === 'new'
            ? 'The test engine has not started: start the application first.'
            : 'The test engine has stopped.',
        ),
      );
    }
    let abort: (error: Error) => void = () => undefined;
    const running = new Promise<TestResponse>((resolve, reject) => {
      abort = reject;
      this.#run(method, path, options).then(resolve, reject);
    });
    this.#pending.set(running, abort);
    void running.then(
      () => this.#pending.delete(running),
      () => this.#pending.delete(running),
    );
    return running;
  }

  /** Send a `GET` request, as `call('GET', ...)`. */
  get(path: string, options?: TestEngineRequestOptions): Promise<TestResponse> {
    return this.call('GET', path, options);
  }

  /** Send a `POST` request, as `call('POST', ...)`. */
  post(
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse> {
    return this.call('POST', path, options);
  }

  /** Send a `PUT` request, as `call('PUT', ...)`. */
  put(path: string, options?: TestEngineRequestOptions): Promise<TestResponse> {
    return this.call('PUT', path, options);
  }

  /** Send a `PATCH` request, as `call('PATCH', ...)`. */
  patch(
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse> {
    return this.call('PATCH', path, options);
  }

  /** Send a `DELETE` request, as `call('DELETE', ...)`. */
  delete(
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse> {
    return this.call('DELETE', path, options);
  }

  async #run(
    method: HttpMethod,
    url: string,
    options: TestEngineRequestOptions,
  ): Promise<TestResponse> {
    const mark = url.indexOf('?');
    const path = mark === -1 ? url : url.slice(0, mark);
    const response: TestResponse = {
      sent: false,
      status: 200,
      headers: {},
      body: undefined,
    };
    const base = {
      method,
      path,
      query: new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1)),
      headers: new Headers(options.headers),
      body: options.body,
      rawBody: rawBytes(options.rawBody, options.body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    for (const route of this.#routes) {
      if (route.method !== method) continue;
      let params: Record<string, string> | undefined;
      try {
        params = match(route.path, path);
      } catch (error) {
        // A malformed escape such as `%E0%A4%A`: Express answers 400 before
        // any handler, so does this engine.
        if (!(error instanceof URIError)) throw error;
        return Object.assign(response, { sent: true, status: 400 });
      }
      if (params === undefined) continue;
      await route.handle(this.exchange({ ...base, params }, response));
      return response;
    }
    if (this.#fallback === undefined) {
      throw new Error('The test engine has no fallback: start the app.');
    }
    await this.#fallback(this.exchange({ ...base, params: {} }, response));
    return response;
  }
}

/** One request to a `TestEngine` and its response. */
class TestExchange implements EngineExchange<TestRequest, TestResponse> {
  constructor(
    readonly request: TestRequest,
    readonly response: TestResponse,
  ) {}

  respond(reply: Reply): void {
    const response = this.response;
    if (response.sent) return;
    response.sent = true;
    if (reply.status !== undefined) response.status = reply.status;
    Object.assign(response.headers, reply.headers);
    response.body = reply.body;
  }

  headersSent(): boolean {
    return this.response.sent;
  }

  hasHeader(name: string): boolean {
    const lower = name.toLowerCase();
    return Object.keys(this.response.headers).some(
      (own) => own.toLowerCase() === lower,
    );
  }

  statusCode(): number {
    return this.response.status;
  }

  /** Resolves at once: a test response is complete when its handler returns. */
  finished(): Promise<void> {
    return Promise.resolve();
  }

  readBody(): unknown {
    return this.request.body;
  }

  readRawBody(): Uint8Array {
    return this.request.rawBody ?? rawBytes(undefined, this.request.body);
  }

  /** `options.signal` of the call, or a signal that never aborts. */
  signal(): AbortSignal {
    return this.request.signal ?? new AbortController().signal;
  }

  readRequest(): RequestView {
    const { method, path, params, query, headers } = this.request;
    return { method, path, params, query, headers };
  }
}

// Express's path syntax, as the core's route checks read it too
// (packages/core/src/app/paths.ts); the conformance checks run both this
// engine and ExpressEngine, so the two can't drift apart unnoticed.

/** Literal text: no characters with a meaning in Express's path syntax. */
const LITERAL = /^[^:*{}()[\]?+!\\]*$/;
/** A parameter's name, as in `:id` or `*path`. */
const NAME = /^[A-Za-z_$][\w$]*$/;

/** `path` without one trailing slash, which Express's default routing ignores. */
function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * Throw unless every segment of `pattern` is literal text, `:name`, or
 * (last) `*name`: what `match` understands.
 */
function assertSupported(pattern: string): void {
  const segments = pattern.split('/');
  for (const [i, segment] of segments.entries()) {
    if (LITERAL.test(segment)) continue;
    const wildcard = segment.startsWith('*') && i === segments.length - 1;
    if ((segment.startsWith(':') || wildcard) && NAME.test(segment.slice(1))) {
      continue;
    }
    throw new Error(
      `The test engine can't match the route path "${pattern}": it supports ` +
        'literal segments, ":name" segments and a last "*name" segment.',
    );
  }
}

/**
 * The parameters of `path` if it matches `pattern`: `:name` matches one
 * segment, `*name` (last) the rest of the path.
 */
function match(
  pattern: string,
  path: string,
): Record<string, string> | undefined {
  // One trailing slash is ignored on both, as Express's default routing does.
  const want = trimSlash(pattern).split('/');
  const got = trimSlash(path).split('/');
  const params: Record<string, string> = {};
  for (const [i, segment] of want.entries()) {
    if (segment.startsWith('*') && i === want.length - 1) {
      const rest = got.slice(i);
      if (rest.length === 0 || rest.join('') === '') return undefined;
      params[segment.slice(1)] = rest.map(decodeURIComponent).join('/');
      return params;
    }
    const value = got[i];
    if (value === undefined) return undefined;
    if (segment.startsWith(':')) {
      if (value === '') return undefined;
      params[segment.slice(1)] = decodeURIComponent(value);
    } else if (segment.toLowerCase() !== value.toLowerCase()) return undefined;
  }
  return want.length === got.length ? params : undefined;
}
