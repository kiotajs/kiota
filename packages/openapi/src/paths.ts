/*
 * Route paths in Express's syntax (`/users/:id`, `/files/*rest`,
 * `/users{/:id}`), as OpenAPI path templates (`/users/{id}`).
 */

/** One OpenAPI path for a route path, with the parameters it holds. */
export interface OpenApiPath {
  /** The path template, such as `/users/{id}`. */
  readonly template: string;
  /** Its parameters, in order. */
  readonly params: readonly PathParam[];
}

/** A parameter of a path. */
export interface PathParam {
  readonly name: string;
  /** Whether it is a `*name` wildcard, which matches slashes too. */
  readonly wildcard: boolean;
}

type Item =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'param'; readonly param: PathParam }
  | { readonly kind: 'group'; readonly items: readonly Item[] };

/** An item once its group is read in or left out. */
type Flat = Exclude<Item, { readonly kind: 'group' }>;

/** Characters that end an unquoted parameter name, as in `PathParams`. */
const NAME_CHAR = /[^\x20-\x23\x25-\x2f\x3a-\x40\x5b-\x5e\x60\x7b-\x7e]/u;

/** At most this many OpenAPI paths for one route path (two per optional part). */
const MAX_PATHS = 16;

/** Why `toOpenApiPaths` couldn't convert a path. */
export class PathError extends Error {}

/**
 * The OpenAPI paths for the route path `path`: one, or one for each way its
 * optional parts (`{...}`) can be left in or out, longest first. Throws a
 * `PathError` for a path it can't express.
 */
export function toOpenApiPaths(path: string): OpenApiPath[] {
  const [items, end] = parse(path, 0, false);
  if (end !== path.length) throw new PathError(`unmatched "}" in ${path}`);
  const variants = expand(items);
  if (variants.length > MAX_PATHS) {
    throw new PathError(`${path} has too many optional parts`);
  }
  const seen = new Set<string>();
  const paths: OpenApiPath[] = [];
  for (const variant of variants) {
    let template = '';
    const params: PathParam[] = [];
    for (const item of variant) {
      if (item.kind === 'text') {
        if (/[{}]/u.test(item.text)) {
          throw new PathError(`${path} has a literal brace`);
        }
        template += item.text;
      } else {
        template += `{${item.param.name}}`;
        params.push(item.param);
      }
    }
    template = template.replace(/\/{2,}/gu, '/');
    if (!template.startsWith('/')) template = `/${template}`;
    if (seen.has(template)) continue;
    seen.add(template);
    paths.push({ template, params });
  }
  return paths;
}

/** The items of `path` from `start`, up to its end or, in a group, its `}`. */
function parse(
  path: string,
  start: number,
  inGroup: boolean,
): [Item[], number] {
  const items: Item[] = [];
  let text = '';
  const flush = (): void => {
    if (text !== '') items.push({ kind: 'text', text });
    text = '';
  };
  let index = start;
  while (index < path.length) {
    const char = path.charAt(index);
    if (char === '\\') {
      text += path.charAt(index + 1);
      index += 2;
    } else if (char === '{') {
      flush();
      const [group, end] = parse(path, index + 1, true);
      if (path.charAt(end) !== '}') {
        throw new PathError(`unclosed "{" in ${path}`);
      }
      items.push({ kind: 'group', items: group });
      index = end + 1;
    } else if (char === '}') {
      if (!inGroup) throw new PathError(`unmatched "}" in ${path}`);
      flush();
      return [items, index];
    } else if (char === ':' || char === '*') {
      const [name, end] = readName(path, index + 1);
      if (name === '') {
        text += char;
        index += 1;
      } else {
        flush();
        items.push({
          kind: 'param',
          param: { name, wildcard: char === '*' },
        });
        index = end;
      }
    } else {
      text += char;
      index += 1;
    }
  }
  flush();
  return [items, index];
}

/** The parameter name at `start`, quoted (`"user-id"`) or not, and where it ends. */
function readName(path: string, start: number): [string, number] {
  if (path.charAt(start) === '"') {
    const close = path.indexOf('"', start + 1);
    if (close === -1) throw new PathError(`unclosed quote in ${path}`);
    return [path.slice(start + 1, close), close + 1];
  }
  let end = start;
  while (end < path.length && NAME_CHAR.test(path.charAt(end))) end += 1;
  return [path.slice(start, end), end];
}

/** Every way to read `items`, each group in or out, those with more first. */
function expand(items: readonly Item[]): Flat[][] {
  let variants: Flat[][] = [[]];
  for (const item of items) {
    if (item.kind !== 'group') {
      variants = variants.map((variant) => [...variant, item]);
      continue;
    }
    const inner = expand(item.items);
    const next: Flat[][] = [];
    for (const variant of variants) {
      for (const choice of inner) next.push([...variant, ...choice]);
      next.push(variant);
      if (next.length > MAX_PATHS * 4) {
        throw new PathError('too many optional parts');
      }
    }
    variants = next;
  }
  return variants;
}
