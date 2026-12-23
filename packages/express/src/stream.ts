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
    return Readable.from(body as AsyncIterable<unknown>);
  }
  return undefined;
}

/**
 * Send `stream` as the body of `response`, and resolve once it is all
 * written. Headers go out with the first chunk, so a stream that fails
 * before it (such as a file that doesn't exist) can still be answered as an
 * error; a later failure rejects too, and the caller cuts the response.
 * Destroys the stream when the client goes away, and resolves.
 */
export async function sendStream(
  response: ServerResponse,
  stream: Readable,
): Promise<void> {
  const gone = new AbortController();
  const closed = (): void => {
    gone.abort();
    stream.destroy();
  };
  if (response.destroyed) {
    stream.destroy();
    return;
  }
  response.once('close', closed);
  try {
    for await (const chunk of stream) {
      if (!response.write(chunk)) {
        await once(response, 'drain', { signal: gone.signal });
      }
    }
    response.end();
  } catch (error) {
    // Nobody is there to answer.
    if (!gone.signal.aborted) throw error;
  } finally {
    response.off('close', closed);
  }
}
