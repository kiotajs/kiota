import type { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

/** A body sent as it is read: a readable stream (Node.js or web) or a `Blob`. */
export type BodyStream = Readable | ReadableStream | Blob;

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

/** Close a stream that won't be sent. */
export function closeStream(stream: object): void {
  if ('getReader' in stream) {
    const web = stream as ReadableStream;
    if (!web.locked) web.cancel().catch(() => undefined);
    return;
  }
  (stream as Partial<Readable>).destroy?.();
}

/**
 * Close a stream nobody began to read, such as a file a handler returned
 * and an interceptor answered over, which would stay open. One somebody
 * reads, such as into another stream, is theirs to close.
 */
export function closeUnread(stream: object): void {
  // `null` until something reads, pipes or listens.
  const { readableFlowing } = stream as Partial<Readable>;
  if ('getReader' in stream || readableFlowing === null) closeStream(stream);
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
