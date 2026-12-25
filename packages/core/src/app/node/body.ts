import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

/**
 * `body` as a `Buffer` when it is bytes (a `Buffer`, another typed array or
 * `DataView`, or an `ArrayBuffer`), sharing its memory; otherwise `undefined`.
 */
export function asBuffer(body: unknown): Buffer | undefined {
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return undefined;
}

/** `body` as a Node.js stream when it is a readable stream (Node.js or web) or a `Blob`; otherwise `undefined`. */
export function asStream(body: unknown): Readable | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  if (body instanceof Readable) return body;
  if (body instanceof Blob) {
    return Readable.fromWeb(body.stream());
  }
  if ('getReader' in body) return Readable.fromWeb(body as ReadableStream);
  // A Readable of another copy of the streams library, such as readable-stream.
  if ('pipe' in body && Symbol.asyncIterator in body) {
    const source = body as AsyncIterable<unknown> & Partial<Readable>;
    const stream = Readable.from(source);
    // Destroying the wrapper before it is read leaves the source open.
    stream.once('close', () => {
      source.on?.('error', ignore);
      source.destroy?.();
    });
    return stream;
  }
  return undefined;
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
