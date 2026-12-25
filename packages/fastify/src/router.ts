import type { IncomingMessage } from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  matchPath,
  type EngineRoute,
  type HttpMethod,
  type RoutePath,
} from '@kiotajs/core/engine';

/** One of the application's routes. */
export type Route = EngineRoute<FastifyRequest, FastifyReply>;

/** A route as Fastify's router gets it, for one method. */
export interface FastifyRoute {
  readonly method: HttpMethod;
  /** The path in Fastify's syntax. */
  readonly url: string;
  /**
   * What may answer a request that Fastify's router gives this route: the
   * routes added before it that match some of its paths too, then itself.
   */
  readonly candidates: readonly Route[];
}

/** The route that answers a request, and the path parameters it reads. */
export interface Match {
  readonly route: Route;
  readonly params: Readonly<Record<string, string>>;
}

/**
 * The application's routes, on Fastify's router. That one finds a route
 * fast, but not always the one kiota's rules pick: it prefers the most
 * specific path, where kiota takes the first one added, and it compares
 * text decoded (`/%61bc` is `/abc`). So it only narrows a request down, and
 * `matchPath` decides, as on every engine.
 */
export class Router {
  readonly #byMethod = new Map<string, Route[]>();

  constructor(routes: readonly Route[]) {
    for (const route of routes) {
      this.#add(route.method, route);
      if (route.method === 'GET') this.#add('HEAD', route);
    }
  }

  #add(method: HttpMethod, route: Route): void {
    const list = this.#byMethod.get(method);
    if (list === undefined) this.#byMethod.set(method, [route]);
    else list.push(route);
  }

  /** What to add to Fastify: a `GET` route for `HEAD` too. */
  fastifyRoutes(): FastifyRoute[] {
    return [...this.#byMethod].flatMap(([method, routes]) => {
      const added = new Set<string>();
      const shapes = routes.map(({ path }) => shapeOf(path));
      return routes.flatMap((route, index): FastifyRoute[] => {
        const url = urlOf(route.path);
        // The paths that are the same to Fastify's router, whatever the
        // parameters' names: it takes one, and `match` finds the others.
        const id = url?.replace(/:[^/]+/g, ':').toLowerCase();
        if (url === undefined || id === undefined || added.has(id)) return [];
        added.add(id);
        const shape = shapes[index] ?? [];
        const before = routes.filter(
          (_, other) => other < index && overlap(shapes[other] ?? [], shape),
        );
        return [
          { method: method as HttpMethod, url, candidates: [...before, route] },
        ];
      });
    });
  }

  /** The first route added that answers `path`, of those `found` may give, or else of all. */
  match(found: FastifyRoute, path: string): Match | undefined {
    return first(found.candidates, path) ?? this.find(found.method, path);
  }

  /** The first route added that answers a request, tried one by one: for one Fastify's router has no route for. */
  find(method: string, path: string): Match | undefined {
    return first(this.#byMethod.get(method) ?? [], path);
  }
}

function first(routes: readonly Route[], path: string): Match | undefined {
  for (const route of routes) {
    const params = matchPath(route.path, path);
    if (params !== undefined) return { route, params };
  }
  return undefined;
}

/**
 * The path of a request's URL, without its query string: also of an
 * absolute one, as a client of a proxy sends (`GET http://host/users`).
 */
export function pathOf({ url = '/' }: IncomingMessage): string {
  const path = url.replace(/[?#].*$/s, '');
  if (path.startsWith('/')) return path;
  return path.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, '') || '/';
}

/**
 * `path` in Fastify's syntax: `:name` as it is, `*` for the wildcard, and
 * text decoded, as Fastify compares a request's. `undefined` for text it
 * has no way to write: a `*`, or an escape it keeps, such as `%2F`.
 */
function urlOf(path: RoutePath): string | undefined {
  const parts: string[] = [];
  for (const segment of path.segments) {
    if (segment.kind === 'param') parts.push(`:${segment.name}`);
    else if (segment.kind === 'wildcard') parts.push('*');
    else {
      const text = decoded(segment.text);
      if (text === undefined || /[*%]/.test(text)) return undefined;
      parts.push(text);
    }
  }
  return `/${parts.join('/')}`;
}

function decoded(text: string): string | undefined {
  try {
    return decodeURI(text);
  } catch {
    // Not an escape, such as `100%`: no request has it either.
    return undefined;
  }
}

/** A path's segments, for comparing: a literal's text as a URL has it, in lower case, `:` or `*`. */
type Shape = readonly string[];

function shapeOf(path: RoutePath): Shape {
  const texts = path.encoded.toLowerCase().split('/').slice(1);
  return path.segments.map((segment, index) => {
    if (segment.kind === 'literal') return texts[index] ?? '';
    return segment.kind === 'param' ? ':' : '*';
  });
}

/** Whether some path matches both `a` and `b`. */
function overlap(a: Shape, b: Shape): boolean {
  for (let index = 0; ; index += 1) {
    const [one, other] = [a[index], b[index]];
    if (one === undefined || other === undefined) return one === other;
    // A wildcard takes the rest, whatever it is.
    if (one === '*' || other === '*') return true;
    if (one !== other && one !== ':' && other !== ':') return false;
  }
}
