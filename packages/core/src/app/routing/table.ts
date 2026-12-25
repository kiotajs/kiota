import type { Container, Key } from '../../di/index.js';
import { describeKey } from '../../di/token.js';
import type {
  HttpEngine,
  HttpMethod,
  RequestOf,
  ResponseOf,
} from '../engine.js';
import { ApplicationError } from '../errors.js';
import { hides, matchPath, samePath, type RoutePath } from '../http/path.js';
import { ExceptionHandlers } from '../request/exceptions.js';
import type { HandlerLike, InterceptorLike } from '../request/handlers.js';
import { injectedKeys } from '../request/inject.js';
import { ServiceRef } from '../request/service.js';
import type { GroupOptions, RouteInfo } from './route.js';
import type { ApplicationSetup } from './module.js';

type Engine<Req, Res> = HttpEngine<Req, Res>;

/** A route as the application keeps it until `start`. */
export interface Route<Req, Res> {
  readonly method: HttpMethod;
  /** The full path, group prefixes included. */
  readonly path: RoutePath;
  readonly handler: HandlerLike<Engine<Req, Res>>;
  /** What `app.routes()` lists for it. */
  readonly info: RouteInfo;
  /** Its `engine` option, for the engine. */
  readonly options: object | undefined;
  /** The interceptor lists that apply, outermost first: the app's, each group's, the route's own. */
  readonly interceptors: readonly (readonly InterceptorLike<
    Engine<Req, Res>
  >[])[];
  /** The exception handlers that apply, nearest first: the innermost group's, ..., the app's. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/**
 * What the app, or one of its groups, gives the routes added in it. The
 * interceptor and exception handler lists are shared, not copied, so what
 * is added to a group later still applies to its earlier routes.
 */
export interface RouteScope<Req, Res> {
  /** The path prefix, the enclosing groups' included. */
  readonly prefix: string;
  /** The interceptor lists that apply, outermost first; its own is last. */
  readonly interceptors: readonly InterceptorLike<Engine<Req, Res>>[][];
  /** The exception handlers that apply, nearest first; its own are first. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
  /** What it passes on to its routes, the enclosing groups' included. */
  readonly options: GroupOptions;
}

/** A scope inside `outer`, or the app's own, which has none. */
export function newRouteScope<Req, Res>(
  prefix: string,
  options: GroupOptions,
  outer?: RouteScope<Req, Res>,
): RouteScope<Req, Res> {
  return {
    prefix,
    interceptors: [...(outer?.interceptors ?? []), []],
    exceptions: [new ExceptionHandlers(), ...(outer?.exceptions ?? [])],
    options,
  };
}

/** What every builder of one app shares: the app itself. */
export interface Host<E extends HttpEngine> {
  /** The app, for what a module adds that isn't a route. */
  app(): ApplicationSetup<E>;
  add(route: Route<RequestOf<E>, ResponseOf<E>>): void;
  /** `HttpEngine.routeOptions` of the app's engine. */
  engineOptions(): readonly string[] | undefined;
  /** Throw if the app started: it can't `action` any more. */
  assertConfiguring(action: string): void;
}

/** The app's routes, in the order they were added. */
export class RouteTable<Req, Res> {
  readonly #routes: Route<Req, Res>[] = [];

  get routes(): readonly Route<Req, Res>[] {
    return this.#routes;
  }

  /**
   * The methods the routes for `path` answer, as an `Allow` header lists
   * them: none for a path no route has.
   */
  methodsFor(path: string): readonly string[] {
    const methods = new Set<string>();
    for (const route of this.#routes) {
      if (!matches(route.path, path)) continue;
      methods.add(route.method);
      if (route.method === 'GET') methods.add('HEAD');
    }
    return [...methods];
  }

  /**
   * Keep `route`, unless a route added before it answers every request it
   * would: it would never run, since the first route that matches wins and
   * a `GET` route answers `HEAD` too.
   */
  add(route: Route<Req, Res>): void {
    const name = `${route.method} ${route.path.text}`;
    for (const earlier of this.#routes) {
      const asGet = route.method === 'HEAD' && earlier.method === 'GET';
      if (earlier.method !== route.method && !asGet) continue;
      const same = samePath(earlier.path, route.path);
      if (!same && !hides(earlier.path, route.path)) continue;
      const other = `${earlier.method} ${earlier.path.text}`;
      throw new ApplicationError(
        asGet
          ? `The route ${name} would never run: ${other}, added before it, also answers HEAD requests for every path it matches. Add the HEAD route first.`
          : same
            ? `The route ${name} is already registered${other === name ? '' : ` as ${other}`}; a second one would never run.`
            : `The route ${name} would never run: ${other}, added before it, matches every path it does. Add the more specific route first.`,
      );
    }
    this.#routes.push(route);
  }
}

function matches(route: RoutePath, path: string): boolean {
  try {
    return matchPath(route, path) !== undefined;
  } catch {
    // A malformed escape: no route answers it.
    return false;
  }
}

/**
 * Throw if a route, or the app's own interceptors (which also run for
 * unmatched requests), name a key that `container` doesn't have and that
 * isn't one of `scopeKeys`: a handler or interceptor with `service`, or
 * a service a function takes with `inject`.
 */
export function assertKeysRegistered<Req, Res>(
  routes: readonly Route<Req, Res>[],
  appInterceptors: readonly InterceptorLike<Engine<Req, Res>>[],
  container: Container,
  scopeKeys: readonly Key[] = [],
): void {
  const missing = new Set<string>();
  const present = new Set<Key>(scopeKeys);
  const need = (key: Key): void => {
    if (!present.has(key) && !container.has(key)) {
      missing.add(describeKey(key));
    }
  };
  const check = (value: unknown): void => {
    if (value instanceof ServiceRef) need(value.key);
    else injectedKeys(value).forEach(need);
  };
  appInterceptors.forEach(check);
  for (const route of routes) {
    check(route.handler);
    route.interceptors.flat().forEach(check);
  }
  if (missing.size > 0) {
    throw new ApplicationError(
      `Routes use services that are not registered: ${[...missing].join(', ')}.`,
    );
  }
}
