/*
 * A test request's body, given as a value: what a server would make of it,
 * without encoding and parsing it.
 */

/**
 * `body` as the application would read it: the JSON value it is sent as, so
 * that a `Date` arrives as a string and a field that is `undefined` doesn't
 * arrive. Strings and bytes stay as they are.
 */
export function sentValue(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) return body;
  return JSON.parse(JSON.stringify(body)) as unknown;
}

/**
 * `body`'s bytes as a client would send them: bytes and strings as they
 * are, other values as JSON text, nothing for `undefined`.
 */
export function sentBytes(body: unknown): Uint8Array {
  if (body === undefined) return new Uint8Array();
  if (body instanceof Uint8Array) return body;
  return new TextEncoder().encode(
    typeof body === 'string' ? body : JSON.stringify(body),
  );
}
