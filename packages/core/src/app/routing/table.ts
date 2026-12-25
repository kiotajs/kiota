import type { Container, Key } from '../../di/index.js';
import { describeKey } from '../../di/token.js';
import { ApplicationError } from '../../errors.js';
import { hides, samePath, type RoutePath } from '../../http/path.js';
import type { HttpMethod } from '../../http/request.js';
import { ExceptionHandlers } from '../request/exceptions.js';
import type { HandlerLike, InterceptorLike } from '../request/handlers.js';
import type { RouteInfo } from '../request/contract.js';
import { injectedKeys } from '../request/inject.js';
import { ServiceRef } from '../request/service.js';
import type { GroupOptions } from './route.js';
import type { ApplicationSetup } from './module.js';

/** A route as the application keeps it until `start`. */
export interface Route {
  readonly method: HttpMethod;
  /** The full path, group prefixes included. */
  readonly path: RoutePath;
  readonly handler: HandlerLike;
  /** What `app.routes()` lists for it. */
  readonly info: RouteInfo;
  /** The interceptor lists that apply, outermost first: the app's, each group's, the route's own. */
  readonly interceptors: readonly (readonly InterceptorLike[])[];
  /** The exception handlers that apply, nearest first: the innermost group's, ..., the app's. */
  readonly exceptions: readonly ExceptionHandlers[];
  /** The largest body it reads, in bytes; `undefined` for the app's limit. */
  readonly bodyLimit: number | undefined;
}

/**
 * What the app, or one of its groups, gives the routes added in it. The
 * interceptor and exception handler lists are shared, not copied, so what
 * is added to a group later still applies to its earlier routes.
 */
export interface GroupState {
  /** The path prefix, the enclosing groups' included. */
  readonly prefix: string;
  /** The interceptor lists that apply, outermost first; its own is last. */
  readonly interceptors: readonly InterceptorLike[][];
  /** The exception handlers that apply, nearest first; its own are first. */
  readonly exceptions: readonly ExceptionHandlers[];
  /** What it passes on to its routes, the enclosing groups' included. */
  readonly options: GroupOptions;
}

/** The state of a group inside `outer`, or the app's own, which is in none. */
export function newGroupState(
  prefix: string,
  options: GroupOptions,
  outer?: GroupState,
): GroupState {
  return {
    prefix,
    interceptors: [...(outer?.interceptors ?? []), []],
    exceptions: [new ExceptionHandlers(), ...(outer?.exceptions ?? [])],
    options,
  };
}

/** What every builder of one app shares: the app itself. */
export interface Host {
  /** The app, for what a module adds that isn't a route. */
  app(): ApplicationSetup;
  add(route: Route): void;
  /** Throw if the app started: it can't `action` any more. */
  assertConfiguring(action: string): void;
}

/** The app's routes, in the order they were added. */
export class RouteTable {
  readonly #routes: Route[] = [];

  get routes(): readonly Route[] {
    return this.#routes;
  }

  /**
   * Keep `route`, unless a route added before it answers every request it
   * would: it would never run, since the first route that matches wins and
   * a `GET` route answers `HEAD` too.
   */
  add(route: Route): void {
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

/**
 * Throw if a route, or the app's own interceptors (which also run for
 * unmatched requests), name a key that `container` doesn't have and that
 * isn't one of `scopeKeys`: a handler or interceptor with `service`, or
 * a service a function takes with `inject`.
 */
export function assertKeysRegistered(
  routes: readonly Route[],
  appInterceptors: readonly InterceptorLike[],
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
