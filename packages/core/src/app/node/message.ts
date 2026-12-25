import type { IncomingMessage, ServerResponse } from 'node:http';

/** `request`'s headers as a `Headers`: a repeated one has all its values. */
export function requestHeaders(request: IncomingMessage): Headers {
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
export function requestQuery(url: string): URLSearchParams {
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
