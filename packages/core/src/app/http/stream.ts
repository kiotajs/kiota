/** Whether `stream` can be read for its bytes, rather than only written to. */
export function isReadable(stream: object): boolean {
  return (
    stream instanceof Blob ||
    typeof (stream as { getReader?: unknown }).getReader === 'function' ||
    Symbol.asyncIterator in stream
  );
}

/** Whether `body` is a Node.js stream, a web stream or a `Blob`: JSON can't hold one. */
export function isStream(body: unknown): body is object {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body instanceof Blob ||
      typeof (body as { pipe?: unknown }).pipe === 'function' ||
      typeof (body as { getReader?: unknown }).getReader === 'function')
  );
}
