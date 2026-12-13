import {
  addressUrl,
  type EngineAddress,
  type ListenOptions,
} from '@kiotajs/core';

/** What `testClient` needs of an application. */
export interface Startable {
  start(options: ListenOptions): Promise<EngineAddress>;
  stop(): Promise<void>;
}

/** Options for `testClient`. */
export interface TestClientOptions {
  /** Defaults to `127.0.0.1`, so tests never listen on a public interface. */
  readonly host?: string;
  /**
   * Headers sent with every request, such as `{ authorization: 'Bearer t' }`,
   * as an object, a `Headers` or a list of pairs. A request's own headers
   * replace these, by name.
   */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
}

/**
 * A `fetch` `Response` whose `json()` takes the type of the body, as in
 * `await response.json<User>()`. The type is what the test expects: the
 * body is parsed, not checked.
 */
export interface TestClientResponse extends Response {
  /** The body, parsed as JSON, typed as `T` (`unknown` by default). */
  json<T = unknown>(): Promise<T>;
}

/** A request for `TestClient.request`: `fetch` options, plus `json` to send a body as JSON. */
export interface TestRequestInit extends RequestInit {
  /** Sent as the body, as JSON, with `content-type: application/json`. */
  readonly json?: unknown;
}

/**
 * Sends requests to a started application, through its real engine. Stop
 * the app with `close()`, or with `await using`.
 */
export interface TestClient extends AsyncDisposable {
  /** The app's base URL, such as `http://127.0.0.1:53124`. */
  readonly url: string;
  /** Send a request to `path`, such as `/users/7?full=1`. */
  request(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Send a `GET` request, as `request(path, { ...init, method: 'GET' })`. */
  get(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Send a `POST` request, as `request(path, { ...init, method: 'POST' })`. */
  post(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Send a `PUT` request, as `request(path, { ...init, method: 'PUT' })`. */
  put(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Send a `PATCH` request, as `request(path, { ...init, method: 'PATCH' })`. */
  patch(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Send a `DELETE` request, as `request(path, { ...init, method: 'DELETE' })`. */
  delete(path: string, init?: TestRequestInit): Promise<TestClientResponse>;
  /** Stop the application. */
  close(): Promise<void>;
}

/**
 * Start `app` on a free local port and return a client for it. The app
 * runs as it would in production (engine, scopes, hooks, disposal), so
 * tests cover all of it.
 *
 * @example
 * await using client = await testClient(new Application(new ExpressEngine()).install(users));
 * const response = await client.get('/users/7');
 */
export async function testClient(
  app: Startable,
  options: TestClientOptions = {},
): Promise<TestClient> {
  const host = options.host ?? '127.0.0.1';
  const { port } = await app.start({ host, port: 0 });
  const url = addressUrl({ host, port });
  const defaults = new Headers(options.headers);
  const request = (
    path: string,
    { json, ...init }: TestRequestInit = {},
  ): Promise<TestClientResponse> => {
    const headers = new Headers(defaults);
    new Headers(init.headers).forEach((value, name) => {
      headers.set(name, value);
    });
    if (json !== undefined) headers.set('content-type', 'application/json');
    // Only the type of `json()` differs: it is the same `fetch` response.
    return fetch(`${url}${path}`, {
      ...init,
      headers,
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    }) as Promise<TestClientResponse>;
  };
  const method =
    (name: string) =>
    (path: string, init: TestRequestInit = {}): Promise<TestClientResponse> =>
      request(path, { ...init, method: name });
  const close = (): Promise<void> => app.stop();
  return {
    url,
    request,
    get: method('GET'),
    post: method('POST'),
    put: method('PUT'),
    patch: method('PATCH'),
    delete: method('DELETE'),
    close,
    [Symbol.asyncDispose]: close,
  };
}
