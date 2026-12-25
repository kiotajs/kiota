import { isPromiseLike } from '../../di/guards.js';
import type { AbstractConstructor, Container, Key } from '../../di/index.js';
import type { ConfigKey } from '../config.js';
import type {
  HttpEngine,
  RequestOf,
  ResponseOf,
} from '../../engine/contract.js';
import { ApplicationError } from '../../errors.js';
import { parseBodyLimit } from '../../http/body.js';
import type { JoinPath } from '../../http/params.js';
import { joinPath, parsePath } from '../../http/path.js';
import type { ProblemOptions } from '../../http/problem.js';
import type { HttpMethod } from '../../http/request.js';
import type { Logger } from '../log.js';
import { answerWith } from '../request/exceptions.js';
import type {
  ExceptionHandler,
  HandlerLike,
  InterceptorLike,
  ResponseHook,
} from '../request/handlers.js';
import {
  DOC_OPTIONS,
  GROUP_DOC_OPTIONS,
  GROUP_OPTIONS,
  INPUTS,
  ROUTE_OPTIONS,
  assertDocs,
  assertInput,
  assertKnown,
  assertProblem,
  assertResponses,
  assertTarget,
  mergeDocs,
  mergeResponses,
  pick,
} from './check-options.js';
import type { GroupOptions, RouteInfo, RouteOptions } from './route.js';
import type {
  ApplicationSetup,
  LifecycleHook,
  Module,
  ReadyHook,
  RouteHandler,
  Routes,
} from './module.js';
import { newRouteScope, type Host, type RouteScope } from './table.js';

/** `E` as routes are kept: by its request and response objects. */
type Engine<E> = HttpEngine<RequestOf<E>, ResponseOf<E>>;

/**
 * Adds routes, interceptors and exception handlers to one `RouteScope`: a group,
 * or the app, which extends it. Its members are documented on `Routes`,
 * which editors show for them too.
 */
export class RouteBuilder<
  Prefix extends string,
  E extends HttpEngine,
> implements Routes<Prefix, E> {
  readonly prefix: Routes<Prefix, E>['prefix'];
  readonly #routeScope: RouteScope<RequestOf<E>, ResponseOf<E>>;
  readonly #host: Host<E>;

  /** @internal */
  constructor(
    routeScope: RouteScope<RequestOf<E>, ResponseOf<E>>,
    host: Host<E>,
  ) {
    this.prefix = routeScope.prefix as Routes<Prefix, E>['prefix'];
    this.#routeScope = routeScope;
    this.#host = host;
  }

  install(module: Module<E>): this {
    this.#host.assertConfiguring('install a module');
    if (typeof module !== 'function') {
      throw new ApplicationError('install needs a module: a function.');
    }
    const app = this.#host.app();
    const inApp = this.#routeScope.interceptors.length === 1;
    const setup = inApp
      ? app
      : new GroupSetup(this.#routeScope, this.#host, app);
    refuseAsync(
      (module as (app: ApplicationSetup<E>) => unknown)(setup),
      'A module',
    );
    return this;
  }

  intercept(interceptor: InterceptorLike<E>): this {
    this.#host.assertConfiguring('add an interceptor');
    assertTarget(interceptor, 'intercept');
    this.#routeScope.interceptors
      .at(-1)
      ?.push(interceptor as InterceptorLike<Engine<E>>);
    return this;
  }

  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, E>,
  ): this;
  exception(
    type: AbstractConstructor<unknown>,
    status: number,
    options?: ProblemOptions,
  ): this;
  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, E> | number,
    options?: ProblemOptions,
  ): this {
    this.#host.assertConfiguring('add an exception handler');
    if (options !== undefined) assertProblem(options, typeof handler);
    this.#routeScope.exceptions[0]?.add(
      type,
      typeof handler === 'number'
        ? answerWith(handler, options)
        : (handler as ExceptionHandler<Err, Engine<E>>),
    );
    return this;
  }

  route<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    given?: O,
  ): this {
    const options = (given ?? {}) as RouteOptions<Engine<E>>;
    this.#host.assertConfiguring('add a route');
    assertTarget(handler, 'handle');
    assertKnown(options, ROUTE_OPTIONS, 'A route');
    const own = [...(options.interceptors ?? [])];
    for (const interceptor of own) assertTarget(interceptor, 'intercept');
    assertInput(options);
    assertResponses(options.responses, "A route's");
    assertDocs(options.docs, DOC_OPTIONS, "A route's");
    const { bodyLimit } = options;
    const routeScope = this.#routeScope;
    const full = parsePath(joinPath(routeScope.prefix, path));
    const info: RouteInfo = Object.freeze({
      method,
      path: full.text,
      ...pick(options, INPUTS),
      ...mergeResponses(routeScope.options, options),
      docs: mergeDocs(routeScope.options.docs, options.docs),
    });
    this.#host.add({
      method,
      path: full,
      handler: handler as HandlerLike<Engine<E>>,
      info,
      interceptors: [...routeScope.interceptors, own],
      exceptions: routeScope.exceptions,
      bodyLimit:
        bodyLimit === undefined ? undefined : parseBodyLimit(bodyLimit),
    });
    return this;
  }

  get<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this {
    return this.route('GET', path, handler, options);
  }

  post<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this {
    return this.route('POST', path, handler, options);
  }

  put<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this {
    return this.route('PUT', path, handler, options);
  }

  patch<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this {
    return this.route('PATCH', path, handler, options);
  }

  delete<
    Path extends string,
    const O extends RouteOptions<E> = RouteOptions<E>,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<E, Prefix, Path, O, R>,
    options?: O,
  ): this {
    return this.route('DELETE', path, handler, options);
  }

  group<Path extends string>(
    prefix: Path,
    define: (group: Routes<JoinPath<Prefix, NoInfer<Path>>, E>) => void,
  ): this;
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (group: Routes<JoinPath<Prefix, NoInfer<Path>>, E>) => void,
  ): this;
  group(
    prefix: string,
    // `never`: each overload's callback takes its own prefix's routes.
    optionsOrDefine: GroupOptions | ((group: never) => void),
    maybeDefine?: (group: never) => void,
  ): this {
    this.#host.assertConfiguring('add a group');
    const [options, define] =
      typeof optionsOrDefine === 'function'
        ? [{}, optionsOrDefine]
        : [optionsOrDefine, maybeDefine];
    if (typeof define !== 'function') {
      throw new ApplicationError(
        'A group needs a function to define its routes.',
      );
    }
    assertKnown(options, GROUP_OPTIONS, 'A group');
    assertResponses(options.responses, "A group's");
    assertDocs(options.docs, GROUP_DOC_OPTIONS, "A group's");
    const outer = this.#routeScope;
    const routeScope = newRouteScope(
      joinPath(outer.prefix, prefix),
      {
        ...mergeResponses(outer.options, options),
        docs: mergeDocs(outer.options.docs, options.docs),
      },
      outer,
    );
    const group = new RouteBuilder<string, E>(routeScope, this.#host);
    refuseAsync(
      (define as (group: Routes<string, E>) => unknown)(group),
      "A group's function",
    );
    return this;
  }
}

/**
 * Throw if a module or a group's function returned a promise. TypeScript
 * takes an async one, but nothing waits for it: what it adds after an
 * `await` would come too late, such as the interceptor that guards a route
 * added before it.
 */
function refuseAsync(returned: unknown, what: string): void {
  if (!isPromiseLike(returned)) return;
  // The error thrown here stands for whatever it does from now on.
  returned.then(undefined, () => undefined);
  throw new ApplicationError(
    `${what} can't be async: the application doesn't wait for it, so what it adds after an await would be missed. Do async work in app.onStart, or before the application is set up.`,
  );
}

/**
 * The app as a module installed in a group sees it: what it adds to
 * `Routes` goes into the group, and everything else to the app.
 */
class GroupSetup<E extends HttpEngine>
  extends RouteBuilder<'', E>
  implements ApplicationSetup<E>
{
  readonly container: Container;
  readonly engine: E;
  readonly log: Logger;
  readonly stopSignal: AbortSignal;
  readonly #app: ApplicationSetup<E>;

  constructor(
    routeScope: RouteScope<RequestOf<E>, ResponseOf<E>>,
    host: Host<E>,
    app: ApplicationSetup<E>,
  ) {
    super(routeScope, host);
    this.container = app.container;
    this.engine = app.engine;
    this.log = app.log;
    this.stopSignal = app.stopSignal;
    this.#app = app;
  }

  routes(): readonly RouteInfo[] {
    return this.#app.routes();
  }

  config(key: ConfigKey<unknown>): this {
    this.#app.config(key);
    return this;
  }

  declareScopeValue(key: Key): this {
    this.#app.declareScopeValue(key);
    return this;
  }

  onStart(hook: LifecycleHook): this {
    this.#app.onStart(hook);
    return this;
  }

  onReady(hook: ReadyHook): this {
    this.#app.onReady(hook);
    return this;
  }

  onStopping(hook: LifecycleHook): this {
    this.#app.onStopping(hook);
    return this;
  }

  onStopped(hook: LifecycleHook): this {
    this.#app.onStopped(hook);
    return this;
  }

  onResponse(hook: ResponseHook<E>): this {
    this.#app.onResponse(hook);
    return this;
  }
}
