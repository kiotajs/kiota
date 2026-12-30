/**
 * `json`, what a test sends, as JSON text. Throws for a value JSON can't hold,
 * such as a function passed by mistake, which would be sent as no body at all.
 */
export function jsonText(json: unknown): string {
  const text = JSON.stringify(json) as string | undefined;
  if (text !== undefined) return text;
  throw new TypeError(
    `JSON can't hold the value given as \`json\`, of type ${typeof json}.`,
  );
}
