import type { IncomingMessage } from 'node:http';
import type {
  FastifyContextConfig,
  FastifyReply,
  FastifyRequest,
} from 'fastify';
import {
  matchPath,
  type EngineRoute,
  type HttpMethod,
  type RoutePath,
} from '@kiotajs/core/engine';

/** What a route's `engine` option sets for Fastify. */
export interface FastifyRouteOptions {
  /**
   * The route's `config`, which plugins read, such as
   * `{ rateLimit: { max: 5 } }` for `@fastify/rate-limit`, and which
   * `request.routeOptions.config` holds.
   */
  readonly config?: FastifyContextConfig;
}

/** One of the application's routes. */
export type Route = EngineRoute<
  FastifyRequest,
  FastifyReply,
  FastifyRouteOptions
>;

/** A route as Fastify's router gets it, for one method. */
export interface FastifyRoute {
  readonly method: HttpMethod;
  /** The path in Fastify's syntax. */
  readonly url: string;
  readonly config: FastifyContextConfig | undefined;
  /** Set for a contested route: Fastify's router gives it only requests whose `Router.claim` is this. */
  readonly claim: string | undefined;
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
 *
 * That would run the hooks of one route for a request another one answers,
 * which only matters when their `config`s differ: a rate limit could be
 * passed by. Such routes are contested, and `claim` tells Fastify's router
 * which of them a request is for.
 */
export class Router {
  readonly #byMethod = new Map<string, Route[]>();
  readonly #contested = new Map<string, Route[]>();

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
      const known = routes.map((route) => describe(route));
      const contested = known.filter((one) =>
        known.some((other) => contest(one, other)),
      );
      this.#contested.set(
        method,
        contested.map(({ route }) => route),
      );
      return known.flatMap((one, index): FastifyRoute[] => {
        const { route, url, config, decoded } = one;
        if (url === undefined) {
          if (config === undefined) return [];
          throw new Error(
            `The route ${nameOf(route)} can't have a config: Fastify's router has no way to hold its path, so it would run no hooks for it.`,
          );
        }
        const claim = contested.includes(one) ? nameOf(route) : undefined;
        // Fastify's router takes one route for a path, and `match` finds the
        // others; or one for each claim.
        const place = `/${decoded.join('/')} ${claim ?? ''}`;
        if (added.has(place)) return [];
        added.add(place);
        const before = known
          .slice(0, index)
          .filter((other) => overlap(other.shape, one.shape))
          .map((other) => other.route);
        return [
          {
            method: method as HttpMethod,
            url,
            config,
            claim,
            candidates: [...before, route],
          },
        ];
      });
    });
  }

  /** Whether some routes are contested, so that Fastify's router must ask for each request's `claim`. */
  get isContested(): boolean {
    return [...this.#contested.values()].some((routes) => routes.length > 0);
  }

  /** The contested route a request is for, by its name: the first one added that matches. */
  claim(request: IncomingMessage): string | undefined {
    const contested = this.#contested.get(request.method ?? 'GET');
    if (contested === undefined) return undefined;
    try {
      const matched = first(contested, pathOf(request));
      return matched && nameOf(matched.route);
    } catch {
      // A malformed path, which Fastify refuses next.
      return undefined;
    }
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

/** A route, and what it takes to compare it with others. */
interface Known {
  readonly route: Route;
  readonly url: string | undefined;
  readonly shape: Shape;
  /** Its shape as Fastify's router compares it: decoded. */
  readonly decoded: Shape;
  readonly config: FastifyContextConfig | undefined;
}

function describe(route: Route): Known {
  const url = urlOf(route.path);
  const shape = shapeOf(route.path);
  const decoded = url?.replace(/:[^/]+/g, ':').toLowerCase();
  return {
    route,
    url,
    shape,
    decoded: decoded === undefined ? shape : decoded.split('/').slice(1),
    config: route.options?.config,
  };
}

/** Whether Fastify's router could give a request for one of the routes to the other, with another `config`. */
function contest(one: Known, other: Known): boolean {
  if (one.config === other.config) return false;
  return overlap(one.shape, other.shape) || overlap(one.decoded, other.decoded);
}

/** A route's name in errors and claims, such as `GET /users/:id`. */
function nameOf({ method, path }: Route): string {
  return `${method} ${path.text}`;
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
