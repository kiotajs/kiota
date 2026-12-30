/** A header name: an HTTP token (RFC 9110). */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value can't hold: controls (tab aside) and characters above U+00FF. */
const BAD_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

/** Throw a `TypeError` for a header HTTP can't carry: `value` is one of its values. */
export function assertHeader(name: string, value: unknown): void {
  if (!HEADER_NAME.test(name)) {
    throw new TypeError(`Invalid header name: ${JSON.stringify(name)}.`);
  }
  if (typeof value !== 'string' || BAD_VALUE.test(value)) {
    throw new TypeError(`Invalid value for the header ${name}.`);
  }
}

/** The headers that say where a body ends: they follow from the body. */
export const FRAMING: ReadonlySet<string> = new Set([
  'content-length',
  'transfer-encoding',
]);

/** A content type's `charset` parameter. */
const CHARSET = /;\s*charset\s*=\s*("[^"]*"|[^;]*)/gi;

/** The charset a content type names, in lower case, if any. */
export function charsetOf(contentType: string): string | undefined {
  const [, charset] = /;\s*charset\s*=\s*"?([^\s;"]+)/i.exec(contentType) ?? [];
  return charset?.toLowerCase();
}

/** `contentType` for text that is sent as UTF-8, whatever charset it names. */
export function asUtf8(contentType: string): string {
  if (charsetOf(contentType) === 'utf-8') return contentType;
  return `${contentType.replace(CHARSET, '')}; charset=utf-8`;
}

/**
 * Whether a `Content-Type` header says the body is JSON: `application/json`,
 * `text/json`, or any type that ends in `+json`, such as
 * `application/problem+json`, whatever its parameters.
 */
export function isJsonType(contentType: string | null | undefined): boolean {
  const type = (contentType ?? '').split(';', 1)[0]?.trim() ?? '';
  return /^(?:(?:application|text)\/json|[^\s/]+\/[^\s/]+\+json)$/i.test(type);
}
