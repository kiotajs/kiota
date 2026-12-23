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
 * `body`, or when it is a readable stream (Node.js or web), what it holds:
 * a string when every chunk is one, otherwise bytes. Stops reading once
 * `signal` aborts, as a server does when the client goes away.
 */
export async function collected(
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  if (typeof body !== 'object' || body === null) return body;
  if (!('pipe' in body || 'getReader' in body)) return body;
  if (!(Symbol.asyncIterator in body)) return body;
  const stop = (): void => {
    if ('destroy' in body) (body as { destroy(): void }).destroy();
  };
  signal?.addEventListener('abort', stop, { once: true });
  const chunks: (string | Uint8Array)[] = [];
  try {
    for await (const chunk of body as AsyncIterable<string | Uint8Array>) {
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
