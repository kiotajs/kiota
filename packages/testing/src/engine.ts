import type {
  HttpEngine,
  HttpMethod,
  ListenOptions,
  StopOptions,
  Reply,
  RequestView,
} from '@kiotajs/core';
import {
  isJsonType,
  matchPath,
  type EngineExchange,
  type EngineFallback,
  type EngineRoute,
  type ListenAddress,
} from '@kiotajs/core/engine';
import { HttpError, Token } from '@kiotajs/core';
import { collected, discard, parsedBody, rawBytes } from './bytes.js';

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
  /** The body's bytes, for `call.readRawBody`; see `TestEngineRequestOptions.rawBody`. */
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
  headers: Record<string, string | readonly string[]>;
  /**
   * The body as the handler gave it, not encoded: a value, not text. A
   * stream is read to its end first: a string when every chunk is one,
   * otherwise its bytes, as a `Uint8Array`. None for a `HEAD` request.
   */
  body: unknown;
}

/** What to send with `TestEngine.call`. */
export interface TestEngineRequestOptions {
  /**
   * The body, as a parsed value (what `call.readBody` checks). It arrives
   * as the JSON value a client would send: a `Date` as a string, a field
   * that is `undefined` not at all. To send a malformed one, or another
   * type, give `rawBody` with its `content-type` instead.
   */
  readonly body?: unknown;
  /**
   * The body's bytes, for `call.readRawBody`: bytes, or a string sent as UTF-8.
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

type Handle = EngineFallback<TestRequest, TestResponse>;

/**
 * An engine that serves an application in memory, without a server or a
 * socket: start the app, then send requests with `call` (or `get`,
 * `post`...). It needs no web framework, so it tests modules written for
 * any engine, and responses keep the handler's value as it was, not
 * encoded.
 *
 * Routes match by method and path, as Express's do: `:name` captures a
 * segment and `*name` the rest of the path, case and one trailing slash
 * are ignored, a `GET` route answers `HEAD` too, and a malformed escape
 * (`%E0%A4%A`) is a `400`. There are no automatic `OPTIONS` responses. An error the app leaves to the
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
  readonly requestKey = TestEngineRequest;
  readonly responseKey = TestEngineResponse;
  readonly #routes: EngineRoute<TestRequest, TestResponse>[] = [];
  /** The calls in flight, each with a function that rejects it. */
  readonly #pending = new Map<Promise<unknown>, (error: Error) => void>();
  #fallback: Handle | undefined;
  #state: 'new' | 'started' | 'stopped' = 'new';

  /** The routes the application added, in order. */
  get routes(): readonly EngineRoute<TestRequest, TestResponse>[] {
    return this.#routes;
  }

  /** Add a route. */
  route(route: EngineRoute<TestRequest, TestResponse>): void {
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
      body: parsedBody(options.body),
      rawBody: rawBytes(options.rawBody, options.body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    if (this.#fallback === undefined) {
      throw new Error('The test engine has no fallback: start the app.');
    }
    const unmatched = this.exchange({ ...base, params: {} }, response);
    for (const route of this.#routes) {
      const answers =
        route.method === method ||
        (method === 'HEAD' && route.method === 'GET');
      if (!answers) continue;
      let params: Record<string, string> | undefined;
      try {
        params = matchPath(route.path, path);
      } catch (error) {
        // A malformed escape such as `%E0%A4%A`.
        if (!(error instanceof URIError)) throw error;
        await this.#fallback(
          unmatched,
          new HttpError(400, undefined, { cause: error }),
        );
        return response;
      }
      if (params === undefined) continue;
      await route.handle(this.exchange({ ...base, params }, response));
      return response;
    }
    await this.#fallback(unmatched);
    return response;
  }
}

/** One request to a `TestEngine` and its response. */
class TestExchange implements EngineExchange<TestRequest, TestResponse> {
  constructor(
    readonly request: TestRequest,
    readonly response: TestResponse,
  ) {}

  async respond(reply: Reply): Promise<void> {
    const { request, response } = this;
    const head = request.method === 'HEAD';
    if (response.sent || head) discard(reply.body);
    if (response.sent) return;
    // Read first, so a stream that fails can still be answered as an error.
    const body = head ? undefined : await collected(reply.body, request.signal);
    response.sent = true;
    if (reply.status !== undefined) response.status = reply.status;
    for (const [name, value] of Object.entries(reply.headers)) {
      const old = nameIn(response.headers, name);
      if (old !== undefined) Reflect.deleteProperty(response.headers, old);
      response.headers[name] = value;
    }
    response.body = body;
  }

  headersSent(): boolean {
    return this.response.sent;
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const own = nameIn(this.response.headers, name);
    return own === undefined ? undefined : this.response.headers[own];
  }

  statusCode(): number {
    return this.response.status;
  }

  /** Resolves at once: a test response is complete when its handler returns. */
  finished(): Promise<void> {
    return Promise.resolve();
  }

  /** The value given as `body`, or `rawBody` parsed when only that was given, as JSON: an object or an array. Another type is a `415`. */
  readBody(): unknown {
    const { body, rawBody, headers } = this.request;
    if (body !== undefined || rawBody === undefined || rawBody.length === 0) {
      return body;
    }
    if (!isJsonType(headers.get('content-type'))) {
      throw new HttpError(
        415,
        'The request body must be JSON, with a JSON content type.',
      );
    }
    try {
      const value = JSON.parse(new TextDecoder().decode(rawBody)) as unknown;
      // As Express's parser, which refuses any other value.
      if (typeof value !== 'object' || value === null) {
        throw new SyntaxError('The JSON body must be an object or an array.');
      }
      return value;
    } catch (error) {
      throw new HttpError(
        400,
        error instanceof Error ? error.message : undefined,
        { cause: error },
      );
    }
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

/** The name in `headers` that is `name` in any case. */
function nameIn(headers: object, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(headers).find((own) => own.toLowerCase() === lower);
}
