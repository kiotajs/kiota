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
