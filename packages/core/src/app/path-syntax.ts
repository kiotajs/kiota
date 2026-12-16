/*
 * The route path syntax the core understands: literal segments, whole
 * `:name` segments and a last `*name` segment, matched as Express's
 * default routing does (one trailing slash ignored, literals in any case).
 * The app's duplicate and shadowed-route checks read paths this way, and
 * an engine with no router of its own, such as `TestEngine`, can match
 * requests with `matchPath`.
 */

/** Literal text: no characters with a meaning in Express's path syntax. */
export const LITERAL = /^[^:*{}()[\]?+!\\]*$/;
/** A parameter's name, as in `:id` or `*path`. */
export const NAME = /^[A-Za-z_$][\w$]*$/;

/** `path` without one trailing slash, which Express's default routing ignores. */
export function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * Whether `pattern` uses only the syntax `matchPath` matches: literal
 * segments, `:name` segments and a last `*name` segment.
 */
export function isPlainPath(pattern: string): boolean {
  const segments = pattern.split('/');
  return segments.every((segment, i) => {
    if (LITERAL.test(segment)) return true;
    const wildcard = segment.startsWith('*') && i === segments.length - 1;
    return (segment.startsWith(':') || wildcard) && NAME.test(segment.slice(1));
  });
}

/**
 * The path parameters of `path` when the route path `pattern` matches it,
 * such as `{ id: '7' }` for `/users/:id` and `/users/7`, decoded; or
 * `undefined` when it doesn't match. One trailing slash is ignored on
 * both, literal segments match in any case, a `:name` segment matches one
 * non-empty segment and a last `*name` the non-empty rest, joined with
 * `/`. Throws a `URIError` for a malformed escape, such as `%E0%A4%A`,
 * which engines answer with `400`. Only for patterns `isPlainPath` accepts.
 */
export function matchPath(
  pattern: string,
  path: string,
): Record<string, string> | undefined {
  const want = trimSlash(pattern).split('/');
  const got = trimSlash(path).split('/');
  const params: Record<string, string> = {};
  for (const [i, segment] of want.entries()) {
    if (segment.startsWith('*') && i === want.length - 1) {
      const rest = got.slice(i);
      if (rest.length === 0 || rest.join('') === '') return undefined;
      params[segment.slice(1)] = rest.map(decodeURIComponent).join('/');
      return params;
    }
    const value = got[i];
    if (value === undefined) return undefined;
    if (segment.startsWith(':')) {
      if (value === '') return undefined;
      params[segment.slice(1)] = decodeURIComponent(value);
    } else if (segment.toLowerCase() !== value.toLowerCase()) return undefined;
  }
  return want.length === got.length ? params : undefined;
}
