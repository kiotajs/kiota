import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { BodyStream } from '../http/stream.js';

/** `body` as a Node.js stream. */
export function asStream(body: BodyStream): Readable {
  if (body instanceof Readable) return body;
  if (body instanceof Blob) return Readable.fromWeb(body.stream());
  if ('getReader' in body) return Readable.fromWeb(body as ReadableStream);
  // A Readable of another copy of the streams library, such as readable-stream.
  const source = body as AsyncIterable<unknown> & Partial<Readable>;
  const stream = Readable.from(source);
  // Destroying the wrapper before it is read leaves the source open.
  stream.once('close', () => {
    source.on?.('error', ignore);
    source.destroy?.();
  });
  return stream;
}

/**
 * Close a stream nobody will read. One still opening, such as a file, may
 * fail after it is destroyed, and an error with no listener ends the process.
 */
export function discardStream(stream: Readable): void {
  stream.on('error', ignore);
  stream.destroy();
}

function ignore(): void {
  // Nobody reads the stream.
}
