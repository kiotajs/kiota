/*
 * Route paths. kiota defines their syntax and what they match, and parses
 * them here only, so a route means the same on every engine: engines, the
 * duplicate and hidden-route checks and tools such as `@kiotajs/openapi`
 * all read the parsed segments. `PathParams` is the same syntax for types.
 */
import { ApplicationError } from '../errors.js';

/** One segment of a route path, between two slashes. */
export type PathSegment =
  /** Text, matched in any case, percent-encoded or not where a URL encodes it. */
  | { readonly kind: 'literal'; readonly text: string }
  /** `:name`: one segment of any text. */
  | { readonly kind: 'param'; readonly name: string }
  /** `*name`, always last: the rest of the path, one segment or more. */
  | { readonly kind: 'wildcard'; readonly name: string };

/** A route path, parsed. */
export interface RoutePath {
  /** The path as the route gave it, prefixes included, such as `/users/:id`. */
  readonly text: string;
  /** `text` as a request's URL has it: `/caf%C3%A9` for `/café`. */
  readonly encoded: string;
  /** Its segments; none for `/`. */
  readonly segments: readonly PathSegment[];
}

/** A parameter's name: an identifier, so `params.name` reads it. */
const NAME = /^[A-Za-z_$][\w$]*$/;
/** Characters with a meaning in some router's syntax, refused in literals. */
const SPECIAL = /[:*{}()[\]?+!\\]/;

/**
 * Parse a route path: literal segments, `:name` segments and a last
 * `*name`. One trailing slash is ignored. Throws an `ApplicationError` that
 * says what is wrong for anything else.
 */
export function parsePath(text: string): RoutePath {
  const refuse = (why: string): never => {
    throw new ApplicationError(`The route path "${text}" ${why}`);
  };
  if (!text.startsWith('/')) refuse('must start with "/".');
  const trimmed = trimSlash(text);
  const parts = trimmed === '/' ? [] : trimmed.slice(1).split('/');
  const names = new Set<string>();
  const segments = parts.map((part, index): PathSegment => {
    const kind = part.startsWith(':')
      ? 'param'
      : part.startsWith('*')
        ? 'wildcard'
        : undefined;
    if (kind === undefined) {
      if (part === '') refuse('has an empty segment.');
      if (SPECIAL.test(part)) {
        refuse(
          `has "${part}", which isn't supported: a segment is text, :name or, last, *name. Add a route for each form, or take the whole segment as a parameter and read it in the handler.`,
        );
      }
      return { kind: 'literal', text: part };
    }
    const name = part.slice(1);
    if (!NAME.test(name)) {
      refuse(
        `has "${part}", whose name isn't an identifier: a parameter is a whole segment, :name or *name, of letters, digits, _ and $.`,
      );
    }
    if (kind === 'wildcard' && index !== parts.length - 1) {
      refuse(`has "${part}" before its end: a wildcard must come last.`);
    }
    if (names.has(name)) refuse(`has two parameters named "${name}".`);
    names.add(name);
    return { kind, name };
  });
  return { text, encoded: encodeText(text), segments };
}

/** `path` without one trailing slash. */
function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * The path parameters of the request path `path` when `route` matches it,
 * such as `{ id: '7' }` for `/users/:id` and `/users/7`, decoded; or
 * `undefined` when it doesn't. One trailing slash is ignored, literal
 * segments match in any case, a parameter matches one non-empty segment and
 * a wildcard the non-empty rest, joined with `/`. Throws a `URIError` for a
 * malformed escape, such as `%E0%A4%A`: pass it to the fallback as a `400`.
 * For an engine with no router of its own, such as `TestEngine`.
 */
export function matchPath(
  route: RoutePath,
  path: string,
): Record<string, string> | undefined {
  const trimmed = trimSlash(path);
  const got = trimmed === '/' ? [] : trimmed.slice(1).split('/');
  const params: Record<string, string> = {};
  for (const [index, segment] of route.segments.entries()) {
    if (segment.kind === 'wildcard') {
      const rest = got.slice(index);
      if (rest.join('') === '') return undefined;
      params[segment.name] = rest.map(decodeURIComponent).join('/');
      return params;
    }
    const value = got[index];
    if (value === undefined || value === '') return undefined;
    if (segment.kind === 'param') {
      params[segment.name] = decodeURIComponent(value);
    } else if (comparable(segment) !== fold(value)) {
      return undefined;
    }
  }
  return route.segments.length === got.length ? params : undefined;
}

/** Whether two route paths match the same requests: only their parameters' names differ. */
export function samePath(a: RoutePath, b: RoutePath): boolean {
  return (
    a.segments.length === b.segments.length &&
    a.segments.every((segment, index) => {
      const other = b.segments[index];
      if (segment.kind !== 'literal') return other?.kind === segment.kind;
      return (
        other?.kind === 'literal' && comparable(segment) === comparable(other)
      );
    })
  );
}

/**
 * Whether `earlier` matches every request path `later` does, so a route at
 * `later` would never run: `/users/:id` hides `/users/me`, and
 * `/files/*path` hides `/files/a/b`.
 */
export function hides(earlier: RoutePath, later: RoutePath): boolean {
  for (const [index, segment] of earlier.segments.entries()) {
    const other = later.segments[index];
    // A wildcard takes one or more segments, of any kind.
    if (segment.kind === 'wildcard') return other !== undefined;
    if (other === undefined || other.kind === 'wildcard') return false;
    if (
      segment.kind === 'literal' &&
      !(other.kind === 'literal' && comparable(segment) === comparable(other))
    ) {
      return false;
    }
  }
  return earlier.segments.length === later.segments.length;
}

/** Each literal segment's text as compared: every route added is compared with those before it. */
const comparables = new WeakMap<PathSegment, string>();

function comparable(segment: PathSegment & { kind: 'literal' }): string {
  let text = comparables.get(segment);
  if (text === undefined) {
    text = fold(segment.text);
    comparables.set(segment, text);
  }
  return text;
}

/** `text` such that two segments that match the same requests are equal. */
function fold(text: string): string {
  return encodeText(text).toLowerCase();
}

/**
 * `text` with the characters a URL's path can't hold percent-encoded, as
 * clients send them. What is encoded already stays as it is.
 */
function encodeText(text: string): string {
  return text.replace(/[^!-~\p{Cs}]|["<>`]/gu, encodeURIComponent);
}

/** `path` under the group prefix `prefix`, as `JoinPath` types it. */
export function joinPath(prefix: string, path: string): string {
  const head = prefix.replace(/\/+$/, '');
  if (path === '/' || path === '') return head === '' ? '/' : head;
  return `${head}${path.startsWith('/') ? '' : '/'}${path}`;
}
