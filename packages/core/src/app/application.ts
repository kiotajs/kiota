import { Container, type Key } from '../di/index.js';
import { describeKey } from '../di/token.js';
import {
  ConfigKey,
  mergeConfig,
  readEntries,
  type ConfigEntry,
  type ConfigSources,
} from './config.js';
import type {
  HttpApp,
  HttpEngine,
  ListenOptions,
  StopOptions,
} from '../engine/contract.js';
import { ApplicationError } from '../errors.js';
import { BODY_LIMIT, parseBodyLimit } from '../http/body.js';
import { TrustedProxies } from '../http/client.js';
import type { ApplicationAddress } from './address.js';
import type { ApplicationOptions } from './application-options.js';
import { Lifecycle } from './lifecycle.js';
import {
  LoggerKey,
  RequestLoggerKey,
  consoleLogger,
  trace,
  type Logger,
} from './log.js';
import { CallKey } from './request/call.js';
import type { RouteInfo } from './request/contract.js';
import { Dispatcher } from './request/dispatcher.js';
import type { ResponseHook } from './request/handlers.js';
import {
  ResponseChecker,
  type ResponseMismatch,
  type ResponseMismatchHandler,
} from './request/responses.js';
import { StopSignalKey } from './stop-signal.js';
import { RouteBuilder } from './routing/route-builder.js';
import type {
  ApplicationSetup,
  LifecycleHook,
  ReadyHook,
} from './routing/module.js';
import {
  RouteTable,
  assertKeysProvided,
  newGroupState,
  type GroupState,
} from './routing/table.js';

/**
 * An HTTP application: a DI container, routes and interceptors, served by an
 * engine such as `ExpressEngine` (@kiotajs/express).
 *
 * Build it with modules (`install`), then `start` it: it builds the
 * container and starts listening. Each request gets its own scope, which
 * holds the engine's request and response and is disposed after the
 * response. `stop` stops the engine, then disposes the container.
 *
 * @example
 * const app = new Application(new ExpressEngine())
 *   .install(database)
 *   .install(users);
 * await app.start({ port: 3000 });
 */
export class Application<E extends HttpEngine = HttpEngine>
  extends RouteBuilder
  implements ApplicationSetup, AsyncDisposable
{
  // The setup members are documented on `ApplicationSetup` and `RouteGroup`,
  // which editors show for these members too.
  readonly container: Container;
  /** The engine that serves the app, such as to reach the Express app it runs. */
  readonly engine: E;
  readonly log: Logger;
  readonly #state: GroupState;
  readonly #table = new RouteTable();
  readonly #lifecycle: Lifecycle;
  readonly #onResponse: ResponseHook[] = [];
  readonly #bodyLimit: number;
  /** The proxies, or what makes them once the container is built. */
  readonly #proxies: () => TrustedProxies;
  readonly #configSource: ConfigSources;
  readonly #config: ConfigEntry[] = [];
  /** Every declared scope value, the app's and its groups'. */
  readonly #scopeKeys = new Set<Key>();
  readonly #onMismatch: ResponseMismatch;

  constructor(engine: E, options: ApplicationOptions = {}) {
    const state = newGroupState('', {});
    super({
      state,
      host: {
        app: () => this,
        add: (route) => {
          this.#table.add(route);
        },
        declare: (key) => {
          this.#scopeKeys.add(key);
        },
        assertConfiguring: (action) => {
          this.#lifecycle.assertConfiguring(action);
        },
      },
    });
    this.#state = state;
    this.engine = engine;
    this.container = options.container ?? new Container();
    this.log = options.log ?? consoleLogger();
    this.#lifecycle = new Lifecycle({
      engine,
      log: this.log,
      stopTimeout: options.stopTimeout,
      prepare: () => this.#prepare(),
      dispose: () => this.container.dispose(),
    });
    this.#bodyLimit = parseBodyLimit(options.bodyLimit ?? BODY_LIMIT);
    const { trustProxy = [] } = options;
    if (typeof trustProxy === 'function') {
      this.#proxies = () => new TrustedProxies(trustProxy(this.container));
    } else {
      const proxies = new TrustedProxies(trustProxy);
      this.#proxies = () => proxies;
    }
    this.#onMismatch = checkMismatch(options.onResponseMismatch ?? 'throw');
    this.#configSource = options.config ?? process.env;
    this.container
      .value(LoggerKey, this.log)
      .value(StopSignalKey, this.stopSignal);
  }

  get stopSignal(): AbortSignal {
    return this.#lifecycle.stopSignal;
  }

  routes(): readonly RouteInfo[] {
    return Object.freeze(this.#table.routes.map((route) => route.info));
  }

  config(key: ConfigKey<unknown>): this {
    this.#lifecycle.assertConfiguring('add configuration');
    // Unknown: plain JavaScript can pass anything.
    const given: unknown = key;
    if (!(given instanceof ConfigKey)) {
      throw new ApplicationError(
        `app.config needs a ConfigKey, not ${describeKey(key)}: make one with new ConfigKey(description, schema).`,
      );
    }
    // Modules that share a setting can each ask for it.
    if (this.#config.some((entry) => entry.key === key)) return this;
    this.#config.push({ key, schema: key.schema, section: key.section });
    return this;
  }

  onStart(hook: LifecycleHook): this {
    this.#lifecycle.onStart(hook);
    return this;
  }

  onReady(hook: ReadyHook): this {
    this.#lifecycle.onReady(hook);
    return this;
  }

  onStopping(hook: LifecycleHook): this {
    this.#lifecycle.onStopping(hook);
    return this;
  }

  onStopped(hook: LifecycleHook): this {
    this.#lifecycle.onStopped(hook);
    return this;
  }

  onResponse(hook: ResponseHook): this {
    this.#lifecycle.assertConfiguring('add a response hook');
    this.#onResponse.push(hook);
    return this;
  }

  /**
   * Read the configuration, check that every handler and interceptor key is
   * registered, build the container (with the engine's request and response
   * keys and the declared keys as scope values), run the start hooks, start
   * listening, log the address and run the ready hooks. If any step fails, the
   * app is stopped (its container disposed), waiting at most `stopTimeout` for
   * requests in flight, and the error is rethrown; an error while stopping it
   * is logged. An app starts once.
   */
  start(options: ListenOptions = {}): Promise<ApplicationAddress> {
    return this.#lifecycle.start(options);
  }

  /**
   * Run the stopping hooks (while requests are still served), abort
   * `stopSignal`, stop the engine, letting in-flight requests finish, run the stopped hooks, then
   * dispose the container. Waits for a `start` in progress first. Safe
   * to call more than once (the first call's options apply), and before
   * `start`, which then can't be called. If the engine fails to stop, the
   * container stays open (requests may still use it) and this rejects;
   * call `stop` again to retry. A lifecycle hook can't call it, since it
   * waits for them: it rejects there. Throw from a start or ready hook to
   * stop the app; in a stopping or stopped hook, it is stopping already. A
   * request's handler must not wait for it either: it waits for the request.
   *
   * `options.timeout` (or the app's `stopTimeout`, 10 seconds by default)
   * bounds the wait for requests in flight: after that many milliseconds the
   * engine closes their connections; `Infinity` waits for them all. Their
   * handlers may still be running when the container is then disposed, so
   * services they use can fail with `DisposedError`; the client has lost the
   * response either way.
   */
  stop(options: StopOptions = {}): Promise<void> {
    return this.#lifecycle.stop(options);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.stop();
  }

  /** Read the configuration, check the wiring and build the container and the routes. */
  async #prepare(): Promise<HttpApp> {
    const config = await readEntries(
      this.#config,
      mergeConfig(this.#configSource),
    );
    for (const [key, value] of config) this.container.value(key, value);
    this.#trace(() => `Read ${String(config.size)} configuration entries`);
    // What every request's scope has.
    const always = [
      this.engine.requestKey,
      this.engine.responseKey,
      RequestLoggerKey,
      CallKey,
    ];
    assertKeysProvided(
      this.#table.routes,
      this.#state,
      this.container,
      always,
      this.#scopeKeys,
    );
    await this.container.build({ scopeKeys: [...always, ...this.#scopeKeys] });
    this.#trace(() => 'Built the container');
    return this.#dispatcher();
  }

  /** The routes, ready to answer requests. */
  #dispatcher(): Dispatcher {
    const routes = this.#table.routes.map((route) => {
      const interceptors = route.interceptors.flat();
      this.#trace(() => {
        const count = interceptors.length;
        return `Route ${route.method} ${route.path.text}${count === 0 ? '' : `, with ${String(count)} interceptor${count === 1 ? '' : 's'}`}`;
      });
      return {
        method: route.method,
        path: route.path,
        handler: route.handler,
        interceptors,
        info: route.info,
        bodyLimit: route.bodyLimit ?? this.#bodyLimit,
        exceptions: route.exceptions,
      };
    });
    return new Dispatcher(
      {
        engine: this.engine,
        container: this.container,
        onResponse: this.#onResponse,
        log: this.log,
        responses: new ResponseChecker(this.#onMismatch),
        proxies: this.#proxies(),
      },
      routes,
      {
        interceptors: this.#state.interceptors.flat(),
        info: undefined,
        bodyLimit: this.#bodyLimit,
        exceptions: this.#state.exceptions,
      },
    );
  }

  #trace(message: () => string): void {
    trace(this.log, message);
  }
}

/** `mode`, if it is a `ResponseMismatch`. */
function checkMismatch(mode: unknown): ResponseMismatch {
  if (mode === 'warn' || mode === 'throw') return mode;
  if (typeof mode === 'function') return mode as ResponseMismatchHandler;
  throw new ApplicationError(
    `onResponseMismatch must be 'throw', 'warn' or a function, not ${String(mode)}.`,
  );
}
