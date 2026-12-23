import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

/** `body` as a Node.js stream when it is a readable stream (Node.js or web) or a `Blob`. */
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
export function discard(stream: Readable): void {
  stream.on('error', ignore);
  stream.destroy();
}

function ignore(): void {
  // Nobody reads the stream.
}

/**
 * Send `stream` as the body of `response`, and resolve once it is all
 * written. Calls `begin`, which sets the status and headers, once there is
 * a first chunk or the end, so a stream that fails before it (such as a
 * file that doesn't exist) can still be answered as an error, without them; a later failure rejects too, and the caller cuts the response.
 * Destroys the stream when the client goes away, and resolves.
 */
export async function sendStream(
  response: ServerResponse,
  stream: Readable,
  begin: () => void,
): Promise<void> {
  const gone = new AbortController();
  const closed = (): void => {
    gone.abort();
    stream.destroy();
  };
  if (response.destroyed) {
    discard(stream);
    return;
  }
  response.once('close', closed);
  let begun = false;
  try {
    for await (const chunk of stream) {
      if (!begun) begin();
      begun = true;
      if (!response.write(chunk)) {
        await once(response, 'drain', { signal: gone.signal });
      }
    }
    if (!begun) begin();
    response.end();
  } catch (error) {
    // Nobody is there to answer.
    if (!gone.signal.aborted) throw error;
  } finally {
    response.off('close', closed);
  }
}
