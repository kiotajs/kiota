import { compareKey, type PathSegment, type RoutePath } from './path.js';
import type { HttpMethod } from './request.js';

/** The route that answers a request, and the path parameters it reads, decoded. */
export interface RouteMatch<T> {
  readonly route: T;
  readonly params: Readonly<Record<string, string>>;
}

/** A route where its path ends. */
interface Leaf<T> {
  readonly route: T;
  /** How many routes were added before it. */
  readonly order: number;
  readonly segments: readonly PathSegment[];
}

/** What the routes added so far have after one start of a path. */
class Node<T> {
  /** By the text of the next segment, as `compareKey` gives it. */
  readonly literals = new Map<string, Node<T>>();
  param: Node<T> | undefined;
  /** The route that ends here. */
  leaf: Leaf<T> | undefined;
  /** The route that takes whatever follows. */
  wildcard: Leaf<T> | undefined;
}

/** Every method a route can have, in the order an `Allow` header lists them. */
const METHODS: readonly HttpMethod[] = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];

/**
 * Finds the route that answers a request: the first one added whose method
 * and path match. A `GET` route answers `HEAD` too. Text matches in any
 * case, a parameter one segment that isn't empty, and a wildcard the rest
 * of the path; one trailing slash is ignored.
 */
export class Router<T> {
  readonly #roots = new Map<string, Node<T>>();
  #count = 0;

  add(method: HttpMethod, path: RoutePath, route: T): void {
    const { segments } = path;
    const leaf: Leaf<T> = { route, order: this.#count, segments };
    this.#count += 1;
    this.#insert(method, leaf);
    if (method === 'GET') this.#insert('HEAD', leaf);
  }

  #insert(method: HttpMethod, leaf: Leaf<T>): void {
    let node = this.#roots.get(method);
    if (node === undefined) this.#roots.set(method, (node = new Node()));
    for (const segment of leaf.segments) {
      // An earlier route that ends in the same place keeps it: it wins.
      if (segment.kind === 'wildcard') {
        node.wildcard ??= leaf;
        return;
      }
      if (segment.kind === 'param') {
        node = node.param ??= new Node();
        continue;
      }
      const key = compareKey(segment.text);
      let next: Node<T> | undefined = node.literals.get(key);
      if (next === undefined) node.literals.set(key, (next = new Node()));
      node = next;
    }
    node.leaf ??= leaf;
  }

  /** The route for `method` and `path`, a request's path without its query string, which must be well formed (see `isWellFormed`). */
  find(method: string, path: string): RouteMatch<T> | undefined {
    const root = this.#roots.get(method);
    if (root === undefined || !path.startsWith('/')) return undefined;
    const parts = partsOf(path);
    const leaf = firstLeaf(root, parts, 0, undefined);
    if (leaf === undefined) return undefined;
    return { route: leaf.route, params: paramsOf(leaf.segments, parts) };
  }

  /** The methods the routes for `path` answer, as an `Allow` header lists them: none for a path no route has. */
  methodsFor(path: string): readonly HttpMethod[] {
    return METHODS.filter((method) => this.find(method, path) !== undefined);
  }
}

/** The segments of a request path, one trailing slash left out. */
function partsOf(path: string): readonly string[] {
  const text = path.slice(1, path.endsWith('/') ? -1 : undefined);
  return text === '' ? [] : text.split('/');
}

/**
 * The leaf added first of those under `node` that match `parts` from
 * `index` on, or `found` when that one was added before them.
 */
function firstLeaf<T>(
  node: Node<T>,
  parts: readonly string[],
  index: number,
  found: Leaf<T> | undefined,
): Leaf<T> | undefined {
  const part = parts[index];
  if (part === undefined) return earlier(found, node.leaf);
  let first = found;
  if (node.wildcard !== undefined && hasText(parts, index)) {
    first = earlier(first, node.wildcard);
  }
  if (node.literals.size > 0) {
    // Most requests spell the path as the route does.
    const literal =
      node.literals.get(part) ?? node.literals.get(compareKey(part));
    if (literal !== undefined) {
      first = firstLeaf(literal, parts, index + 1, first);
    }
  }
  if (node.param !== undefined && part !== '') {
    first = firstLeaf(node.param, parts, index + 1, first);
  }
  return first;
}

function earlier<T>(
  a: Leaf<T> | undefined,
  b: Leaf<T> | undefined,
): Leaf<T> | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  return a.order < b.order ? a : b;
}

/** Whether `parts` has a segment that isn't empty from `index` on. */
function hasText(parts: readonly string[], index: number): boolean {
  return parts.some((part, at) => at >= index && part !== '');
}

function paramsOf(
  segments: readonly PathSegment[],
  parts: readonly string[],
): Record<string, string> {
  const params: Record<string, string> = {};
  // Not over `entries()`, which makes an array for each segment.
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === undefined) break;
    if (segment.kind === 'param') {
      params[segment.name] = decodeURIComponent(parts[index] ?? '');
    } else if (segment.kind === 'wildcard') {
      const rest = parts.slice(index);
      params[segment.name] = rest.map(decodeURIComponent).join('/');
    }
  }
  return params;
}
