import type { ApplicationAddress, ListenOptions } from '@kiotajs/core';
import { jsonText } from './json.js';

/** What `testClient` needs of an application. */
export interface Startable {
  start(options: ListenOptions): Promise<ApplicationAddress>;
  stop(): Promise<void>;
}

/** Options for `testClient`. */
export interface TestClientOptions {
  /** Defaults to `127.0.0.1`, so tests never listen on a public interface. */
  readonly host?: string;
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
export interface TestClientRequestInit extends RequestInit {
  /**
   * Sent as the body, as JSON, with `content-type: application/json`. The
   * request rejects for a value JSON can't hold, such as a function.
   */
  readonly json?: unknown;
}

/** Options for `TestClient.with`. */
export interface TestClientDefaults {
  /**
   * Headers the derived client sends with every request, such as
   * `{ authorization: 'Bearer t' }`, as an object, a `Headers` or a list of
   * pairs, over the ones this client sends: a header named here replaces
   * this client's, by name, and a request's own headers replace both.
   */
  readonly headers?: ConstructorParameters<typeof Headers>[0];
}

/**
 * Sends requests to a started application, through its real engine. Stop
 * the app with `close()` (in a `finally`), or with `await using` where the
 * runtime has it.
 */
export interface TestClient extends AsyncDisposable {
  /** The app's base URL, such as `http://127.0.0.1:53124`. */
  readonly url: string;
  /** Send a request to `path`, such as `/users/7?full=1`. */
  request(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  /** Send a `GET` request, as `request(path, { ...init, method: 'GET' })`. */
  get(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  /** Send a `POST` request, as `request(path, { ...init, method: 'POST' })`. */
  post(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  /** Send a `PUT` request, as `request(path, { ...init, method: 'PUT' })`. */
  put(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  /** Send a `PATCH` request, as `request(path, { ...init, method: 'PATCH' })`. */
  patch(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  /** Send a `DELETE` request, as `request(path, { ...init, method: 'DELETE' })`. */
  delete(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  /**
   * A client for the same app with more default headers, such as an admin's
   * token beside an anonymous client:
   * `const admin = client.with({ headers: { authorization: 'Bearer staff' } })`.
   * It shares the app, so closing either one stops it.
   */
  with(defaults: TestClientDefaults): TestClient;
  /** Stop the application. */
  close(): Promise<void>;
}

/**
 * Start `app` on a free local port and return a client for it. The app
 * runs as it would in production (engine, scopes, hooks, disposal), so
 * tests cover all of it.
 *
 * @example
 * const client = await testClient(new Application(new ExpressEngine()).install(users));
 * try {
 *   const response = await client.get('/users/7');
 * } finally {
 *   await client.close();
 * }
 */
export async function testClient(
  app: Startable,
  options: TestClientOptions = {},
): Promise<TestClient> {
  const host = options.host ?? '127.0.0.1';
  const { url } = await app.start({ host, port: 0 });
  const close = (): Promise<void> => app.stop();
  return client(url, new Headers(), close);
}

function client(
  url: string,
  defaults: Headers,
  close: () => Promise<void>,
): TestClient {
  const request = async (
    path: string,
    { json, ...init }: TestClientRequestInit = {},
  ): Promise<TestClientResponse> => {
    const headers = withHeaders(defaults, init.headers);
    if (json !== undefined) headers.set('content-type', 'application/json');
    // Only the type of `json()` differs: it is the same `fetch` response.
    return (await fetch(`${url}${path}`, {
      ...init,
      headers,
      ...(json === undefined ? {} : { body: jsonText(json) }),
    })) as TestClientResponse;
  };
  const method =
    (name: string) =>
    (
      path: string,
      init: TestClientRequestInit = {},
    ): Promise<TestClientResponse> =>
      request(path, { ...init, method: name });
  return {
    url,
    request,
    get: method('GET'),
    post: method('POST'),
    put: method('PUT'),
    patch: method('PATCH'),
    delete: method('DELETE'),
    with: ({ headers }) => client(url, withHeaders(defaults, headers), close),
    close,
    [Symbol.asyncDispose]: close,
  };
}

/** `base`, with each of `more` replacing the header of its name. */
function withHeaders(
  base: Headers,
  more: ConstructorParameters<typeof Headers>[0],
): Headers {
  const headers = new Headers(base);
  new Headers(more).forEach((value, name) => {
    headers.set(name, value);
  });
  return headers;
}
