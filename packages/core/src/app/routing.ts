import { Token, type Container } from '../di/index.js';
import { describeKey } from '../di/token.js';
import type { HttpMethod } from './engine.js';
import { ApplicationError } from './errors.js';
import { HttpError } from './http.js';
import { ServiceRef } from './service.js';
import type {
  HandlerLike,
  InterceptorLike,
  RouteOptions,
  RouteParams,
  Routes,
} from './types.js';

/** A route as the application keeps it until `start`. */
export interface Route<Req, Res> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly handler: HandlerLike<Req, Res>;
  /** The interceptor lists that apply, outermost first: the app's, each group's, the route's own. */
  readonly interceptors: readonly (readonly InterceptorLike<Req, Res>[])[];
}

/**
 * Throw unless `value` is something a route can run: a function, an object
 * with `method`, or `service(key)`. A key alone is refused, so it isn't
 * mistaken for a function to call.
 */
function assertTarget(value: unknown, method: 'handle' | 'intercept'): void {
  if (typeof value === 'function' || value instanceof ServiceRef) return;
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)[method] === 'function'
  ) {
    return;
  }
  const [what, member] =
    method === 'handle'
      ? ['A handler', 'a handle()']
      : ['An interceptor', 'an intercept()'];
  const keyHint =
    typeof value === 'string' ||
    typeof value === 'symbol' ||
    value instanceof Token
      ? ` To route to the service ${describeKey(value)}, pass service(key).`
      : '';
  throw new ApplicationError(
    `${what} must be a function, an object with ${member} method, or service(key).${keyHint}`,
  );
}

function joinPath(prefix: string, path: string): string {
  const head = prefix.replace(/\/+$/, '');
  if (path === '/' || path === '') return head === '' ? '/' : head;
  return `${head}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** The app's routes, or a group's. */
export class RouteGroup<Req, Res> implements Routes<Req, Res, string> {
  readonly #interceptors: InterceptorLike<Req, Res>[] = [];
  readonly #prefix: string;
  readonly #outer: readonly (readonly InterceptorLike<Req, Res>[])[];
  readonly #add: (route: Route<Req, Res>) => void;
  readonly #assertConfiguring: (action: string) => void;

  constructor(
    prefix: string,
    outer: readonly (readonly InterceptorLike<Req, Res>[])[],
    add: (route: Route<Req, Res>) => void,
    assertConfiguring: (action: string) => void,
  ) {
    this.#prefix = prefix;
    this.#outer = outer;
    this.#add = add;
    this.#assertConfiguring = assertConfiguring;
  }

  /**
   * The interceptors added to `group` itself: for the app's root group, the
   * app's own. Static, so the group object a `define` callback receives
   * shows nothing beyond `Routes`.
   */
  static ownInterceptors<Req, Res>(
    group: RouteGroup<Req, Res>,
  ): readonly InterceptorLike<Req, Res>[] {
    return [...group.#interceptors];
  }

  /** The interceptor lists for this group's routes. */
  #chain(): readonly (readonly InterceptorLike<Req, Res>[])[] {
    return [...this.#outer, this.#interceptors];
  }

  intercept(interceptor: InterceptorLike<Req, Res>): this {
    this.#assertConfiguring('add an interceptor');
    assertTarget(interceptor, 'intercept');
    this.#interceptors.push(interceptor);
    return this;
  }

  route<Path extends string>(
    method: HttpMethod,
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options: RouteOptions<Req, Res> = {},
  ): this {
    this.#assertConfiguring('add a route');
    assertTarget(handler, 'handle');
    const own = [...(options.intercept ?? [])];
    for (const interceptor of own) assertTarget(interceptor, 'intercept');
    this.#add({
      method,
      path: joinPath(this.#prefix, path),
      handler,
      interceptors: [...this.#chain(), own],
    });
    return this;
  }

  get<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this {
    return this.route('GET', path, handler, options);
  }

  post<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this {
    return this.route('POST', path, handler, options);
  }

  put<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this {
    return this.route('PUT', path, handler, options);
  }

  patch<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this {
    return this.route('PATCH', path, handler, options);
  }

  delete<Path extends string>(
    path: Path,
    handler: HandlerLike<Req, Res, RouteParams<string, Path>>,
    options?: RouteOptions<Req, Res>,
  ): this {
    return this.route('DELETE', path, handler, options);
  }

  group<Path extends string>(
    prefix: Path,
    define: (group: Routes<Req, Res, `${string}/${Path}`>) => void,
  ): this {
    this.#assertConfiguring('add a group');
    const group = new RouteGroup(
      joinPath(this.#prefix, prefix),
      this.#chain(),
      this.#add,
      this.#assertConfiguring,
    );
    // Its routes' parameters are typed from the prefix where it is defined.
    define(group as unknown as Routes<Req, Res, `${string}/${Path}`>);
    return this;
  }
}

/** The handler for requests no route matched. */
export function notFound(): never {
  throw new HttpError(404);
}

/**
 * Throw if a route, or the app's own interceptors (which also run for
 * unmatched requests), name (with `service`) a handler or interceptor that
 * `container` doesn't have.
 */
export function assertKeysRegistered<Req, Res>(
  routes: readonly Route<Req, Res>[],
  appInterceptors: readonly InterceptorLike<Req, Res>[],
  container: Container,
): void {
  const missing = new Set<string>();
  const check = (value: unknown): void => {
    if (value instanceof ServiceRef && !container.has(value.key)) {
      missing.add(describeKey(value.key));
    }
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
