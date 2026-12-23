import type { Readable } from 'node:stream';
import type {
  ReadableStream,
  ReadableStreamDefaultReader,
} from 'node:stream/web';

/**
 * The bytes of a test request's body: `raw` if given, else `body` as a
 * client would send it (bytes and strings as they are, other values as
 * JSON text, nothing for `undefined`).
 */
export function rawBytes(
  raw: Uint8Array | string | undefined,
  body: unknown,
): Uint8Array {
  const value = raw ?? body;
  if (value === undefined) return new Uint8Array();
  if (value instanceof Uint8Array) return value;
  return new TextEncoder().encode(
    typeof value === 'string' ? value : JSON.stringify(value),
  );
}

/**
 * `body`, a test request's, as an engine would have parsed it: the JSON
 * value it is sent as, so that a `Date` arrives as a string and a field
 * that is `undefined` doesn't arrive. Strings and bytes stay as they are.
 */
export function parsedBody(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) return body;
  return JSON.parse(JSON.stringify(body)) as unknown;
}

type Chunk = string | Uint8Array;

/**
 * `body`, or when it is a readable stream (Node.js or web), what it holds:
 * a string when every chunk is one, otherwise bytes. Stops reading, and
 * closes the stream, once `signal` aborts, as a server does when the client
 * goes away.
 */
export async function collected(
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!isReadable(body)) return body;
  const chunks: Chunk[] = [];
  const reader = 'getReader' in body ? body.getReader() : undefined;
  const stop = (): void => {
    if (reader === undefined) discard(body);
    else reader.cancel().catch(ignore);
  };
  if (signal?.aborted === true) stop();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    for await (const chunk of reader === undefined
      ? (body as AsyncIterable<Chunk>)
      : read(reader)) {
      if (signal?.aborted === true) break;
      chunks.push(chunk);
    }
  } catch (error) {
    if (signal?.aborted !== true) throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  if (chunks.length > 0 && chunks.every((chunk) => typeof chunk === 'string')) {
    return chunks.join('');
  }
  return new Uint8Array(
    Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))),
  );
}

/** Close `body` when it is a stream that nobody will read. */
export function discard(body: unknown): void {
  if (!isReadable(body)) return;
  if ('getReader' in body) {
    body.cancel().catch(ignore);
    return;
  }
  // One still opening may fail after it is destroyed.
  body.on?.('error', ignore);
  body.destroy?.();
}

/** Each chunk of a web stream. Unlike iterating it, a pending read ends when `reader` is cancelled. */
async function* read(
  reader: ReadableStreamDefaultReader<Chunk>,
): AsyncGenerator<Chunk> {
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

function isReadable(
  body: unknown,
): body is ReadableStream<Chunk> | (AsyncIterable<Chunk> & Partial<Readable>) {
  return (
    typeof body === 'object' &&
    body !== null &&
    ('getReader' in body || ('pipe' in body && Symbol.asyncIterator in body))
  );
}

function ignore(): void {
  // Nobody reads the stream.
}
