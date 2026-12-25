import { asStream } from '@kiotajs/core/node';
import type { BodyStream, EncodedResponse } from '@kiotajs/core/engine';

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

/**
 * The body of `response` as a client reads it by its content type: the value
 * of JSON, text for `text/*`, bytes for anything else, and `undefined` for
 * none. A stream is read to its end, or until `signal` aborts, as a server
 * stops reading it when the client goes away.
 */
export async function received(
  { body, headers }: EncodedResponse,
  signal?: AbortSignal,
): Promise<unknown> {
  if (body === undefined) return undefined;
  const bytes =
    typeof body === 'string' || body instanceof Uint8Array
      ? body
      : await collected(body, signal);
  const [type = ''] = [headers['content-type'] ?? ''].flat();
  const json = /^[^;]*[/+]json\s*(?:;|$)/i.test(type);
  if (!json && !/^text\//i.test(type)) {
    return typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  }
  const text =
    typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
  return json ? parsed(text) : text;
}

/** The value of JSON `text`, or `text` when it isn't any. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function collected(
  body: BodyStream,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  const stream = asStream(body);
  const stop = (): void => {
    stream.destroy();
  };
  if (signal?.aborted === true) stop();
  signal?.addEventListener('abort', stop, { once: true });
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of stream as AsyncIterable<string | Uint8Array>) {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
  } catch (error) {
    if (signal?.aborted !== true) throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
