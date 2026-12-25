import { asStream } from '@kiotajs/core/node';
import type { BodyStream, EncodedResponse } from '@kiotajs/core/engine';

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
