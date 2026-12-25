import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestView } from '../http/request.js';

/** What the app can't read off the request itself, as its engine knows it. */
export interface NodeRequestTarget {
  /** The path, without the query string. */
  readonly path: string;
  /** The path parameters; empty when no route matched. */
  readonly params: Readonly<Record<string, string>>;
  /** The URL with the query string, such as `/users?page=2`. Defaults to `request.url`. */
  readonly url?: string;
}

/**
 * `request` as the application reads it: an exchange's `readRequest()`. Its
 * `query` and `headers` are only made when first read, since most handlers
 * need neither.
 */
export function requestView(
  request: IncomingMessage,
  target: NodeRequestTarget,
): RequestView {
  return new NodeRequestView(request, target);
}

/**
 * A class, so that every view shares its getters. In an object literal, each
 * would have its own, and a hidden class with them, which V8 keeps (and the
 * request with it) until its next full garbage collection.
 */
class NodeRequestView implements RequestView {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly #request: IncomingMessage;
  readonly #url: string;
  #query: URLSearchParams | undefined;
  #headers: Headers | undefined;

  constructor(
    request: IncomingMessage,
    { path, params, url }: NodeRequestTarget,
  ) {
    this.method = request.method ?? 'GET';
    this.path = path;
    this.params = params;
    this.#request = request;
    this.#url = url ?? request.url ?? '/';
  }

  get query(): URLSearchParams {
    return (this.#query ??= requestQuery(this.#url));
  }

  get headers(): Headers {
    return (this.#headers ??= requestHeaders(this.#request));
  }
}

/** `request`'s headers as a `Headers`: a repeated one has all its values. */
function requestHeaders(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      headers.append(name, item);
    }
  }
  return headers;
}

/** The query string of `url`, such as `/users?page=2`, parsed. */
function requestQuery(url: string): URLSearchParams {
  const mark = url.indexOf('?');
  return new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1));
}

/** Whether `request` comes with a body, as its headers say. */
export function hasBody(request: IncomingMessage): boolean {
  const length = request.headers['content-length'];
  return (
    request.headers['transfer-encoding'] !== undefined ||
    (length !== undefined && length !== '0')
  );
}

/**
 * Resolves on the response's `finish` (all sent) or `close` (connection
 * gone), or at once after either: an exchange's `finished()`.
 */
export function responseFinished(response: ServerResponse): Promise<void> {
  if (response.writableFinished || response.destroyed) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = (): void => {
      response.off('finish', done);
      response.off('close', done);
      resolve();
    };
    response.on('finish', done);
    response.on('close', done);
  });
}

/**
 * A signal that aborts on the response's `close` when it wasn't complete:
 * the client closed the connection, or stopping the server did, before the
 * whole response went out. Never aborts for a complete response: an
 * exchange's `signal()`.
 */
export function responseSignal(response: ServerResponse): AbortSignal {
  if (response.writableFinished) return new AbortController().signal;
  // `destroyed`, not `closed`: Deno's Node compatibility has no `closed`.
  if (response.destroyed) return AbortSignal.abort(clientGone());
  const controller = new AbortController();
  response.once('close', () => {
    if (!response.writableFinished) controller.abort(clientGone());
  });
  return controller.signal;
}

/** The signal's reason when the connection closed before the response was complete. */
function clientGone(): DOMException {
  return new DOMException(
    'The connection closed before the response was complete.',
    'AbortError',
  );
}
