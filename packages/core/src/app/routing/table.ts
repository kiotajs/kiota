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
  /** The scope values declared where they apply, outermost first: the app's, then each group's. */
  readonly scopeKeys: readonly ReadonlySet<Key>[];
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
  /** The scope values declared where they apply, outermost first; its own are last. */
  readonly scopeKeys: readonly Set<Key>[];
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
    scopeKeys: [...(outer?.scopeKeys ?? []), new Set()],
  };
}

/** What every builder of one app shares: the app itself. */
export interface Host {
  /** The app, for what a module adds that isn't a route. */
  app(): ApplicationSetup;
  add(route: Route): void;
  /** Count `key` as one that some request scopes provide. */
  declare(key: Key): void;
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
 * unmatched requests), name a key that nothing provides: a handler or
 * interceptor with `service`, or a service a function takes with `inject`.
 * The container has it, or `always` does (what each request's scope
 * holds), or it is a scope value declared where the handler or interceptor
 * was added, or around it.
 *
 * Follows what those services name in turn, for a value that is declared
 * (one of `declared`), but only in groups the route isn't in. The rest of
 * what is wrong between services is for `container.build` to say.
 */
export function assertKeysProvided(
  routes: readonly Route[],
  app: GroupState,
  container: Container,
  always: readonly Key[],
  declared: ReadonlySet<Key>,
): void {
  /** Each key nothing provides, with what needs it. */
  const missing = new Map<Key, Set<string>>();
  const elsewhere = new Set<string>();
  const check = (
    value: unknown,
    provided: ReadonlySet<Key>,
    user: string,
  ): void => {
    const keys =
      value instanceof ServiceRef ? [value.key] : injectedKeys(value);
    for (const key of keys) {
      const lacking = container.unregistered(key, provided);
      if (lacking.has(key) && !declared.has(key)) {
        const users = missing.get(key) ?? new Set();
        missing.set(key, users.add(user));
      }
      for (const one of lacking) {
        if (!declared.has(one)) continue;
        const through = one === key ? '' : ` (for ${describeKey(key)})`;
        elsewhere.add(`${user} needs ${describeKey(one)}${through}`);
      }
    }
  };
  /**
   * Check `handler` with every value of `scopeKeys`, and each list of
   * interceptors with those declared up to its level.
   */
  const checkAll = (
    user: string,
    scopeKeys: readonly ReadonlySet<Key>[],
    interceptors: readonly (readonly InterceptorLike[])[],
    handler?: HandlerLike,
  ): void => {
    const provided = (level?: number): ReadonlySet<Key> =>
      new Set([
        ...always,
        ...scopeKeys.slice(0, level).flatMap((keys) => [...keys]),
      ]);
    if (handler !== undefined) check(handler, provided(), user);
    interceptors.forEach((list, level) => {
      if (list.length === 0) return;
      const here = provided(level + 1);
      for (const interceptor of list) check(interceptor, here, user);
    });
  };
  checkAll(APP_INTERCEPTOR, app.scopeKeys, app.interceptors);
  for (const { method, path, handler, interceptors, scopeKeys } of routes) {
    // The app's own interceptors are checked above.
    const own = interceptors.map((list, level) => (level === 0 ? [] : list));
    checkAll(`${method} ${path.text}`, scopeKeys, own, handler);
  }
  if (missing.size > 0) {
    throw new ApplicationError(
      `Routes use services that are not registered:\n${[...missing].map(([key, users]) => `  - ${describeKey(key)}, for ${some(users)}\n`).join('')}Register each in the container. If an interceptor gives one to the request's scope (scope.value), declare its key with declareScopeValue where you add the interceptor.`,
    );
  }
  if (elsewhere.size > 0) {
    throw new ApplicationError(
      `Scope values are used where no interceptor provides them:\n${[...elsewhere].map((line) => `  - ${line}\n`).join('')}Each is declared with declareScopeValue in a group, which counts for that group's routes only. Move the route into the group, or add the interceptor and the declaration where both apply.`,
    );
  }
}

const APP_INTERCEPTOR = 'An interceptor of the app';

/** The first few of `users`, and how many more there are. */
function some(users: ReadonlySet<string>): string {
  const names = [...users].map((user) =>
    user === APP_INTERCEPTOR ? 'an interceptor of the app' : user,
  );
  const more = names.length - 3;
  return `${names.slice(0, 3).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
}
