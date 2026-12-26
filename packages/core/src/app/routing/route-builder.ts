import { isPromiseLike } from '../../di/guards.js';
import type { AbstractConstructor, Container, Key } from '../../di/index.js';
import type { ConfigKey } from '../config.js';
import { ApplicationError } from '../../errors.js';
import { parseBodyLimit } from '../../http/body.js';
import { joinPath, parsePath } from '../../http/path.js';
import type { ProblemOptions } from '../../http/problem.js';
import type { HttpMethod } from '../../http/request.js';
import type { Logger } from '../log.js';
import type { RouteInfo } from '../request/contract.js';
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
  isTarget,
  mergeDocs,
  mergeResponses,
  pick,
} from './check-options.js';
import type { GroupOptions, RouteOptions } from './route.js';
import type {
  ApplicationSetup,
  LifecycleHook,
  Module,
  ReadyHook,
} from './module.js';
import type { RouteGroup } from './route-group.js';
import { newGroupState, type GroupState, type Host } from './table.js';

/** What a builder is made of. */
export interface BuilderParts {
  // Internal members, so that the published types don't need table.ts.
  /** @internal */
  readonly state: GroupState;
  /** @internal */
  readonly host: Host;
}

/**
 * Adds routes, interceptors and exception handlers to one `GroupState`: a
 * group's, or the app's. Its methods take whatever the overloads of
 * `RouteGroup` do, where they are typed and documented.
 */
class Builder implements RouteGroup<string> {
  readonly prefix: string;
  readonly #state: GroupState;
  readonly #host: Host;

  constructor({ state, host }: BuilderParts) {
    this.prefix = state.prefix;
    this.#state = state;
    this.#host = host;
  }

  install(module: Module): this {
    this.#host.assertConfiguring('install a module');
    if (typeof module !== 'function') {
      throw new ApplicationError('install needs a module: a function.');
    }
    const app = this.#host.app();
    const inApp = this.#state.interceptors.length === 1;
    const setup = inApp ? app : new GroupSetup(this.#state, this.#host, app);
    const run: (app: ApplicationSetup) => unknown = module;
    refuseAsync(run(setup), 'A module');
    return this;
  }

  intercept(interceptor: InterceptorLike): this {
    this.#host.assertConfiguring('add an interceptor');
    assertTarget(interceptor, 'intercept');
    this.#state.interceptors.at(-1)?.push(interceptor);
    return this;
  }

  declareScopeValue(key: Key): this {
    this.#host.assertConfiguring('declare a scope value');
    this.#state.scopeKeys.at(-1)?.add(key);
    this.#host.declare(key);
    return this;
  }

  exception(
    type: AbstractConstructor<unknown>,
    handler: ExceptionHandler<never> | number,
    options?: ProblemOptions,
  ): this {
    this.#host.assertConfiguring('add an exception handler');
    if (options !== undefined) assertProblem(options, typeof handler);
    this.#state.exceptions[0]?.add(
      type,
      typeof handler === 'number' ? answerWith(handler, options) : handler,
    );
    return this;
  }

  route(method: HttpMethod, path: string, ...rest: readonly unknown[]): this {
    this.#host.assertConfiguring('add a route');
    const [options = {}, handler] = rest.length > 1 ? rest : [{}, rest[0]];
    assertOptions(options);
    assertTarget(handler, 'handle');
    const own = [...(options.interceptors ?? [])];
    for (const interceptor of own) assertTarget(interceptor, 'intercept');
    assertInput(options);
    assertResponses(options.responses, "A route's");
    assertDocs(options.docs, DOC_OPTIONS, "A route's");
    const { bodyLimit } = options;
    const state = this.#state;
    const full = parsePath(joinPath(state.prefix, path));
    const info: RouteInfo = Object.freeze({
      method,
      path: full.text,
      segments: full.segments,
      ...pick(options, INPUTS),
      ...mergeResponses(state.options, options),
      docs: mergeDocs(state.options.docs, options.docs),
    });
    this.#host.add({
      method,
      path: full,
      handler: handler as HandlerLike,
      info,
      interceptors: [...state.interceptors, own],
      exceptions: state.exceptions,
      scopeKeys: state.scopeKeys,
      bodyLimit:
        bodyLimit === undefined ? undefined : parseBodyLimit(bodyLimit),
    });
    return this;
  }

  get(path: string, ...rest: readonly unknown[]): this {
    return this.route('GET', path, ...rest);
  }

  post(path: string, ...rest: readonly unknown[]): this {
    return this.route('POST', path, ...rest);
  }

  put(path: string, ...rest: readonly unknown[]): this {
    return this.route('PUT', path, ...rest);
  }

  patch(path: string, ...rest: readonly unknown[]): this {
    return this.route('PATCH', path, ...rest);
  }

  delete(path: string, ...rest: readonly unknown[]): this {
    return this.route('DELETE', path, ...rest);
  }

  group(
    prefix: string,
    // `never`: each overload's callback takes its own prefix's group.
    ...rest:
      | [define: (group: never) => void]
      | [options: GroupOptions, define: (group: never) => void]
  ): this {
    this.#host.assertConfiguring('add a group');
    const [options, define] = rest.length === 2 ? rest : [{}, rest[0]];
    if (typeof define !== 'function') {
      throw new ApplicationError(
        'A group needs a function to define its routes.',
      );
    }
    assertKnown(options, GROUP_OPTIONS, 'A group');
    assertResponses(options.responses, "A group's");
    assertDocs(options.docs, GROUP_DOC_OPTIONS, "A group's");
    const outer = this.#state;
    const state = newGroupState(
      joinPath(outer.prefix, prefix),
      {
        ...mergeResponses(outer.options, options),
        docs: mergeDocs(outer.options.docs, options.docs),
      },
      outer,
    );
    const group = new Builder({ state, host: this.#host });
    refuseAsync(
      (define as (group: Builder) => unknown)(group),
      "A group's function",
    );
    return this;
  }
}

/** `Builder`, for the app to extend, with the overloads of `RouteGroup`. */
export const RouteBuilder: new (parts: BuilderParts) => RouteGroup = Builder;

/** Throw unless `options` are a route's, such as a handler given before them. */
function assertOptions(options: unknown): asserts options is RouteOptions {
  if (isTarget(options, 'handle')) {
    throw new ApplicationError(
      "A route's options go before its handler: get(path, options, handler).",
    );
  }
  if (typeof options !== 'object' || options === null) {
    throw new ApplicationError("A route's options must be an object.");
  }
  assertKnown(options, ROUTE_OPTIONS, 'A route');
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
 * `RouteGroup` goes into the group, and everything else to the app.
 */
class GroupSetup extends RouteBuilder implements ApplicationSetup {
  readonly container: Container;
  readonly log: Logger;
  readonly stopSignal: AbortSignal;
  readonly #app: ApplicationSetup;

  constructor(state: GroupState, host: Host, app: ApplicationSetup) {
    super({ state, host });
    this.container = app.container;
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

  onResponse(hook: ResponseHook): this {
    this.#app.onResponse(hook);
    return this;
  }
}
