/**
 * Whether a `Content-Type` header says the body is JSON: `application/json`,
 * `text/json`, or any type that ends in `+json`, such as
 * `application/problem+json`, whatever its parameters. Engines use it to
 * tell which bodies to parse, so that every engine reads the same ones.
 */
export function isJsonType(contentType: string | null | undefined): boolean {
  const type = (contentType ?? '').split(';', 1)[0]?.trim() ?? '';
  return /^(?:(?:application|text)\/json|[^\s/]+\/[^\s/]+\+json)$/i.test(type);
}
