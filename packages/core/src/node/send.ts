import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { EncodedResponse } from '../http/encode.js';
import type { BodyStream } from '../http/stream.js';
import { asStream, discardStream } from './stream.js';

/** Send `encoded` on `response`, as an exchange's `send` does. */
export async function sendResponse(
  response: ServerResponse,
  { status, headers, body }: EncodedResponse,
): Promise<void> {
  const begin = (): void => {
    response.statusCode = status;
    for (const [name, value] of Object.entries(headers)) {
      response.setHeader(name, value);
    }
  };
  if (body === undefined) {
    begin();
    response.end();
  } else if (typeof body === 'string' || body instanceof Uint8Array) {
    begin();
    // For middleware that reads it, such as one that compresses.
    response.setHeader('content-length', Buffer.byteLength(body));
    response.end(body);
  } else {
    await sendStream(response, body, begin);
  }
}

/**
 * Send `body`, and resolve once it is all written. Calls `begin`, which sets
 * the status and headers, once there is a first chunk or the end, so a
 * stream that fails before it (such as a file that doesn't exist) can still
 * be answered as an error, without them. A later failure rejects too.
 * Destroys the stream when the client goes away, and resolves.
 */
async function sendStream(
  response: ServerResponse,
  body: BodyStream,
  begin: () => void,
): Promise<void> {
  const stream = asStream(body);
  if (response.destroyed) {
    discardStream(stream);
    return;
  }
  const gone = new AbortController();
  const closed = (): void => {
    gone.abort();
    stream.destroy();
  };
  response.once('close', closed);
  let begun = false;
  try {
    for await (const chunk of stream as AsyncIterable<unknown>) {
      assertBytes(chunk);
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

function assertBytes(chunk: unknown): asserts chunk is string | Uint8Array {
  if (typeof chunk === 'string' || chunk instanceof Uint8Array) return;
  throw new TypeError(
    'A stream returned as a response must give text or bytes, not objects.',
  );
}
