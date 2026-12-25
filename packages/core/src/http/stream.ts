import type { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

/** Whether `stream` can be read for its bytes, rather than only written to. */
export function isReadable(stream: object): boolean {
  return (
    stream instanceof Blob ||
    typeof (stream as { getReader?: unknown }).getReader === 'function' ||
    Symbol.asyncIterator in stream
  );
}

/** Whether `body` is a Node.js stream, a web stream or a `Blob`: JSON can't hold one. */
export function isStream(body: unknown): body is object {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body instanceof Blob ||
      typeof (body as { pipe?: unknown }).pipe === 'function' ||
      typeof (body as { getReader?: unknown }).getReader === 'function')
  );
}

/**
 * Close a stream nobody began to read, such as a file a handler returned
 * and an interceptor answered over, which would stay open. One somebody
 * reads, such as into another stream, is theirs to close.
 */
export function closeUnread(stream: object): void {
  if ('getReader' in stream) {
    const web = stream as ReadableStream;
    if (!web.locked) web.cancel().catch(() => undefined);
    return;
  }
  const node = stream as Partial<Readable>;
  // `null` until something reads, pipes or listens.
  if (node.readableFlowing === null) node.destroy?.();
}

/**
 * Keep a Node.js stream that fails before anyone reads it from ending the
 * process: a file that doesn't exist fails while interceptors are still
 * finishing, when nothing listens yet. Whoever reads it later still gets
 * the error.
 */
export function holdError(body: unknown): void {
  if (!isStream(body) || !isReadable(body) || !('on' in body)) return;
  (body as NodeJS.EventEmitter).on('error', () => undefined);
}
