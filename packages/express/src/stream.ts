import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { discardStream } from '@kiotajs/core/engine';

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
    discardStream(stream);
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
