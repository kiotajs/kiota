import {
  Token,
  type HttpEngine,
  type HttpMethod,
  type ListenOptions,
  type StopOptions,
} from '@kiotajs/core';
import type {
  BodySource,
  EncodedResponse,
  HttpConnection,
  HttpExchange,
  ListenAddress,
  HttpApp,
} from '@kiotajs/core/engine';
import { sentBytes, sentValue } from '@kiotajs/core/testing';
import { received } from './body.js';
import { jsonText } from './json.js';

/** A request as the test engine hands it to the application. */
export interface TestRequest {
  readonly method: HttpMethod;
  /** The path and query string, such as `/users/7?full=1`. */
  readonly url: string;
  /** The request headers; `get` ignores case. */
  readonly headers: Headers;
  /** The connection it came on; see `TestEngineRequestOptions.connection`. */
  readonly connection: HttpConnection;
  /** The body given as a value (`body`); `undefined` for one the application parses itself, given as `json` or `rawBody`. */
  readonly body: unknown;
  /** The body's bytes, for `call.readRawBody`; see `TestEngineRequestOptions.rawBody`. */
  readonly rawBody: Uint8Array;
  /** What `call.signal` follows; see `TestEngineRequestOptions.signal`. */
  readonly signal?: AbortSignal;
}

/**
 * A response from the test engine. A handler that responds itself sets
 * its fields (and `sent`), as `TestResponseKey` gives it.
 */
export interface TestResponse {
  /** Whether a response was sent. */
  sent: boolean;
  /** The status; `200` unless something set another. */
  status: number;
  /** The headers: those the app sent, by lower-case name, and any a handler set here itself. */
  headers: Record<string, string | readonly string[]>;
  /**
   * The body as a client reads it, by its content type: the value of JSON,
   * a string for `text/*`, and the bytes of anything else, as a
   * `Uint8Array`. A stream is read to its end first. `undefined` when there
   * is none, as for a `HEAD` request.
   */
  body: unknown;
}

/** What to send with `TestEngine.call`. */
export interface TestEngineRequestOptions {
  /**
   * Sent as the body, as JSON, with `content-type: application/json`, as
   * `testClient`'s `json` is: the application parses it, and refuses what it
   * refuses on a server, such as one over its `bodyLimit`. It wins over
   * `body` and `rawBody`. The call rejects for a value JSON can't hold,
   * such as a function.
   */
  readonly json?: unknown;
  /**
   * The body, as a parsed value (what `call.readBody` checks), without a
   * `content-type`: `json` is what a client sends. It arrives as a JSON
   * value: a `Date` as a string, a field that is `undefined` not at all. To send the
   * body as a client does, such as a malformed or too large one, give
   * `rawBody` with its `content-type` instead.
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
   * The connection the request comes on, for `call.client`: such as
   * `{ address: '10.0.0.1' }`, a proxy's, with its `x-forwarded-for` in
   * `headers`. Defaults to `127.0.0.1`, not encrypted.
   */
  readonly connection?: Partial<HttpConnection>;
  /**
   * Abort it to act as a client that goes away: `call.signal` aborts with
   * it, with its reason. The call still resolves once the app is done with
   * the request. Without it, `call.signal` never aborts.
   */
  readonly signal?: AbortSignal;
}

/** The key of the current request, in each request's scope, on a `TestEngine`. */
export const TestRequestKey: Token<TestRequest> = new Token<TestRequest>(
  'TestEngine.Request',
);
/** The key of the current response, in each request's scope, on a `TestEngine`. */
export const TestResponseKey: Token<TestResponse> = new Token<TestResponse>(
  'TestEngine.Response',
);

/**
 * An engine that serves an application in memory, without a server or a
 * socket: start the app, then send requests with `call` (or `get`,
 * `post`...). It needs no web framework, so it tests modules written for
 * any engine. Everything else is as on a server: the application matches
 * the routes, checks the body and encodes the response the same way. Only
 * an error nothing in the application answered differs: it rejects `call`,
 * so the test sees it.
 *
 * @example
 * const engine = new TestEngine();
 * const app = new Application(engine).install(users);
 * await app.start();
 * const response = await engine.get('/users/7');
 * // { status: 200, body: { id: '7', name: 'Ada' }, headers: ..., sent: true }
 * await app.stop();
 */
export class TestEngine implements HttpEngine {
  readonly requestKey: Token<TestRequest> = TestRequestKey;
  readonly responseKey: Token<TestResponse> = TestResponseKey;
  /** The calls in flight, each with a function that rejects it. */
  readonly #pending = new Map<Promise<unknown>, (error: Error) => void>();
  #app: HttpApp | undefined;
  #stopped = false;

  /**
   * The exchange the application gets for `request` and `response`. A
   * subclass can override it to watch or change what the application
   * reads and sends.
   */
  protected exchange(
    request: TestRequest,
    response: TestResponse,
  ): HttpExchange {
    return new TestExchange(request, response);
  }

  /** Start serving `call`. Resolves to `options` (or `127.0.0.1:0`); nothing listens. */
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress> {
    if (this.#app !== undefined) {
      return Promise.reject(new Error('The test engine already started.'));
    }
    this.#app = app;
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
    this.#stopped = true;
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
    const app = this.#app;
    if (app === undefined || this.#stopped) {
      return Promise.reject(
        new Error(
          this.#stopped
            ? 'The test engine has stopped.'
            : 'The test engine has not started: start the application first.',
        ),
      );
    }
    let abort: (error: Error) => void = () => undefined;
    const running = new Promise<TestResponse>((resolve, reject) => {
      abort = reject;
      this.#run(app, method, path, options).then(resolve, reject);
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
    app: HttpApp,
    method: HttpMethod,
    url: string,
    options: TestEngineRequestOptions,
  ): Promise<TestResponse> {
    const headers = new Headers(options.headers);
    let { body, rawBody } = options;
    if (options.json !== undefined) {
      rawBody = jsonText(options.json);
      body = undefined;
      headers.set('content-type', 'application/json');
    }
    const request: TestRequest = {
      method,
      url,
      headers,
      connection: {
        address: '127.0.0.1',
        secure: false,
        ...options.connection,
      },
      body: sentValue(body),
      rawBody: sentBytes(rawBody ?? body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    const response: TestResponse = {
      sent: false,
      status: 200,
      headers: {},
      body: undefined,
    };
    await app.handle(this.exchange(request, response));
    return response;
  }
}

/** One request to a `TestEngine` and its response. */
class TestExchange implements HttpExchange {
  constructor(
    readonly request: TestRequest,
    readonly response: TestResponse,
  ) {}

  get method(): string {
    return this.request.method;
  }

  get url(): string {
    return this.request.url;
  }

  get connection(): HttpConnection {
    return this.request.connection;
  }

  get headers(): Headers {
    return this.request.headers;
  }

  get body(): BodySource | undefined {
    const { body, rawBody } = this.request;
    if (body === undefined && rawBody.length === 0) return undefined;
    return { parsed: body, bytes: [rawBody], decoded: false };
  }

  /** `options.signal` of the call, or a signal that never aborts. */
  get signal(): AbortSignal {
    return this.request.signal ?? new AbortController().signal;
  }

  get status(): number {
    return this.response.status;
  }

  get headersSent(): boolean {
    return this.response.sent;
  }

  header(name: string): string | readonly string[] | undefined {
    const own = nameIn(this.response.headers, name);
    return own === undefined ? undefined : this.response.headers[own];
  }

  async send(encoded: EncodedResponse): Promise<void> {
    const { request, response } = this;
    // Read first, so a stream that fails can still be answered as an error.
    const body = await received(encoded, request.signal);
    response.sent = true;
    response.status = encoded.status;
    for (const [name, value] of Object.entries(encoded.headers)) {
      const old = nameIn(response.headers, name);
      if (old !== undefined) Reflect.deleteProperty(response.headers, old);
      response.headers[name] = value;
    }
    response.body = body;
  }

  /** Resolves at once: a test response is complete when its handler returns. */
  finished(): Promise<void> {
    return Promise.resolve();
  }

  /** A test response that was sent is complete. */
  cut(): boolean {
    return false;
  }
}

/** The name in `headers` that is `name`, given in lower case, in any case. */
function nameIn(headers: object, name: string): string | undefined {
  return Object.keys(headers).find((own) => own.toLowerCase() === name);
}
