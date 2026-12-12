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
  request(path: string, init?: TestRequestInit): Promise<Response>;
  /** Send a `GET` request, as `request(path, { ...init, method: 'GET' })`. */
  get(path: string, init?: TestRequestInit): Promise<Response>;
  /** Send a `POST` request, as `request(path, { ...init, method: 'POST' })`. */
  post(path: string, init?: TestRequestInit): Promise<Response>;
  /** Send a `PUT` request, as `request(path, { ...init, method: 'PUT' })`. */
  put(path: string, init?: TestRequestInit): Promise<Response>;
  /** Send a `PATCH` request, as `request(path, { ...init, method: 'PATCH' })`. */
  patch(path: string, init?: TestRequestInit): Promise<Response>;
  /** Send a `DELETE` request, as `request(path, { ...init, method: 'DELETE' })`. */
  delete(path: string, init?: TestRequestInit): Promise<Response>;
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
  const request = (
    path: string,
    { json, ...init }: TestRequestInit = {},
  ): Promise<Response> => {
    if (json === undefined) return fetch(`${url}${path}`, init);
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    return fetch(`${url}${path}`, {
      ...init,
      headers,
      body: JSON.stringify(json),
    });
  };
  const method =
    (name: string) =>
    (path: string, init: TestRequestInit = {}): Promise<Response> =>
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
