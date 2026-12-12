/*
 * Route paths as Express matches them, for the application's duplicate and
 * hidden-route checks. `TestEngine` (@kiotajs/testing) keeps its own copy of
 * LITERAL, NAME and trimSlash.
 */

/** Literal text: no characters with a meaning in Express's path syntax. */
export const LITERAL = /^[^:*{}()[\]?+!\\]*$/;
/** A parameter's name, as in `:id` or `*path`. */
export const NAME = /^[A-Za-z_$][\w$]*$/;

/** `path` without one trailing slash, which Express's default routing ignores. */
export function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/** A route as far as these checks need it. */
interface RoutePath {
  readonly method: string;
  readonly path: string;
}

/** What makes two routes the same: `GET /users/:` for `GET /Users/:id/`. */
export function routeKey(route: RoutePath): string {
  const segments = trimSlash(route.path)
    .split('/')
    .map((segment) =>
      segment.startsWith(':')
        ? ':'
        : segment.startsWith('*')
          ? '*'
          : segment.toLowerCase(),
    );
  return `${route.method} ${segments.join('/')}`;
}

/** One segment of a path, as far as `shadows` can tell what it matches. */
type Segment =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'param' }
  | { readonly kind: 'rest' };

/**
 * The segments of `path`, or `undefined` when it uses syntax beyond
 * literals, whole-segment `:name` parameters and a last `*name`, such as
 * Express's optional `{...}` parts; those paths are not compared.
 */
function segmentsOf(path: string): Segment[] | undefined {
  const trimmed = trimSlash(path);
  if (!trimmed.startsWith('/')) return undefined;
  if (trimmed === '/') return [];
  const segments: Segment[] = [];
  const parts = trimmed.slice(1).split('/');
  for (const [index, part] of parts.entries()) {
    const name = part.slice(1);
    if (part.startsWith(':') && NAME.test(name)) {
      segments.push({ kind: 'param' });
    } else if (
      part.startsWith('*') &&
      NAME.test(name) &&
      index === parts.length - 1
    ) {
      segments.push({ kind: 'rest' });
    } else if (part !== '' && LITERAL.test(part)) {
      segments.push({ kind: 'literal', text: part.toLowerCase() });
    } else return undefined;
  }
  return segments;
}

/**
 * Whether `earlier` matches every request `later` does, so `later` would
 * never run: same method, and each of its segments is a parameter or the
 * same literal, or a last `*name` that takes the rest. `/users/:id` hides
 * `/users/me`; `/files/*path` hides `/files/a/b`. Paths with other syntax
 * are not compared.
 */
export function shadows(earlier: RoutePath, later: RoutePath): boolean {
  if (earlier.method !== later.method) return false;
  const a = segmentsOf(earlier.path);
  const b = segmentsOf(later.path);
  if (a === undefined || b === undefined) return false;
  for (const [index, segment] of a.entries()) {
    const other = b[index];
    // A wildcard takes one or more segments, of any kind.
    if (segment.kind === 'rest') return other !== undefined;
    if (other === undefined || other.kind === 'rest') return false;
    if (segment.kind === 'literal') {
      if (other.kind !== 'literal' || other.text !== segment.text) return false;
    }
  }
  return a.length === b.length;
}
