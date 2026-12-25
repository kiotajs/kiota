import { AsyncLocalStorage } from 'node:async_hooks';
import { setMaxListeners } from 'node:events';
import { Container, type Key } from '../di/index.js';
import { describeKey } from '../di/token.js';
import {
  ConfigKey,
  mergeConfig,
  readEntries,
  type ConfigEntry,
  type ConfigSources,
} from './config.js';
import {
  withUrl,
  type ApplicationAddress,
  type HttpEngine,
  type ListenOptions,
  type RequestOf,
  type ResponseOf,
  type StopOptions,
} from './engine.js';
import { ApplicationError } from './errors.js';
import {
  Log,
  RequestLog,
  consoleLogger,
  levelEnabled,
  type Logger,
} from './log.js';
import { HttpError } from './http/reply.js';
import type { ApplicationOptions } from './application-options.js';
import type { Call } from './request/call.js';
import type { ResponseHook } from './request/handlers.js';
import { RequestPipeline } from './request/pipeline.js';
import { ResponseChecker, type ResponseMismatch } from './request/responses.js';
import { StopSignal } from './stop-signal.js';
import type { RouteInfo } from './routing/route.js';
import { RouteBuilder } from './routing/route-builder.js';
import type {
  ApplicationSetup,
  LifecycleHook,
  ReadyHook,
} from './routing/module.js';
import {
  RouteTable,
  assertKeysRegistered,
  newRouteScope,
  type RouteScope,
} from './routing/table.js';

/** `E` as the application uses it: typed by its request and response objects. */
type Engine<E> = HttpEngine<RequestOf<E>, ResponseOf<E>>;

type State = 'configuring' | 'starting' | 'started' | 'stopped';

/**
 * An HTTP application: a DI container, routes and interceptors, served by an
 * engine such as `ExpressEngine` (@kiotajs/express).
 *
 * Build it with modules (`install`), then `start` it: it builds the
 * container, hands the routes to the engine and starts listening. Each
 * request gets its own scope, which holds the engine's request and response
 * and is disposed after the response. `stop` stops the engine, then disposes
 * the container.
 *
 * @example
 * const app = new Application(new ExpressEngine())
 *   .install(database)
 *   .install(users);
 * await app.start({ port: 3000 });
 */
export class Application<E extends HttpEngine = HttpEngine>
  extends RouteBuilder<'', E>
  implements ApplicationSetup<E>, AsyncDisposable
{
  // The setup members are documented on `ApplicationSetup` and `Routes`,
  // which editors show for these members too.
  readonly container: Container;
  readonly engine: E;
  /** `engine`, typed by its request and response objects. */
  readonly #engine: Engine<E>;
  readonly log: Logger;
  readonly #routeScope: RouteScope<RequestOf<E>, ResponseOf<E>>;
  readonly #table = new RouteTable<RequestOf<E>, ResponseOf<E>>();
  readonly #onStart: LifecycleHook[] = [];
  readonly #onStopped: LifecycleHook[] = [];
  readonly #onReady: ReadyHook[] = [];
  readonly #onStopping: LifecycleHook[] = [];
  readonly #onResponse: ResponseHook<Engine<E>>[] = [];
  readonly #stopTimeout: number;
  readonly #stopController = new AbortController();
  readonly #configSource: ConfigSources;
  readonly #config: ConfigEntry[] = [];
  readonly #scopeKeys = new Set<Key>();
  readonly #buildScoped: boolean;
  readonly #onMismatch: ResponseMismatch;
  #state: State = 'configuring';
  /** Whether `start` ran the start hooks, so `stop` runs the stopped hooks. */
  #hooksStarted = false;
  /** Whether `stop` ran the stopping hooks, so a retried `stop` doesn't run them again. */
  #stoppingRan = false;
  #starting: Promise<unknown> | undefined;
  /** The lifecycle hook the current code runs in, to refuse a `stop` that would wait for itself. */
  readonly #hook = new AsyncLocalStorage<{
    readonly kind: 'start' | 'stop';
    running: boolean;
  }>();
  #stopping: Promise<void> | undefined;

  constructor(engine: E, options: ApplicationOptions = {}) {
    const routeScope = newRouteScope<RequestOf<E>, ResponseOf<E>>('', {});
    super(routeScope, {
      app: () => this,
      add: (route) => {
        this.#table.add(route);
      },
      engineOptions: () => engine.routeOptions,
      assertConfiguring: (action) => {
        this.#assertConfiguring(action);
      },
    });
    this.#routeScope = routeScope;
    this.engine = engine;
    // What `RequestOf` and `ResponseOf` read off any engine.
    this.#engine = engine as HttpEngine as Engine<E>;
    this.container = options.container ?? new Container();
    this.#stopTimeout = options.stopTimeout ?? STOP_TIMEOUT;
    const invalid = timeoutError(this.#stopTimeout);
    if (invalid !== undefined) throw invalid;
    this.#buildScoped = options.buildScoped === true;
    this.#onMismatch = checkMismatch(options.onResponseMismatch ?? 'throw');
    this.#configSource = options.config ?? process.env;
    this.log = options.log ?? consoleLogger();
    // Each request in flight may listen to it.
    setMaxListeners(0, this.stopSignal);
    this.container.value(Log, this.log).value(StopSignal, this.stopSignal);
  }

  get stopSignal(): AbortSignal {
    return this.#stopController.signal;
  }

  routes(): readonly RouteInfo[] {
    return Object.freeze(this.#table.routes.map((route) => route.info));
  }

  config(key: ConfigKey<unknown>): this {
    this.#assertConfiguring('add configuration');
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

  declareScopeValue(key: Key): this {
    this.#assertConfiguring('declare a scope value');
    this.#scopeKeys.add(key);
    return this;
  }

  onStart(hook: LifecycleHook): this {
    this.#assertConfiguring('add a start hook');
    this.#onStart.push(hook);
    return this;
  }

  onStopped(hook: LifecycleHook): this {
    this.#assertConfiguring('add a stopped hook');
    this.#onStopped.push(hook);
    return this;
  }

  onReady(hook: ReadyHook): this {
    this.#assertConfiguring('add a ready hook');
    this.#onReady.push(hook);
    return this;
  }

  onStopping(hook: LifecycleHook): this {
    this.#assertConfiguring('add a stopping hook');
    this.#onStopping.push(hook);
    return this;
  }

  onResponse(hook: ResponseHook<E>): this {
    this.#assertConfiguring('add a response hook');
    this.#onResponse.push(hook as ResponseHook<Engine<E>>);
    return this;
  }

  /**
   * Read the configuration, build the container (with the engine's
   * request and response keys and the declared keys as scope values, and
   * the scoped services too with `buildScoped`), check that every handler
   * and interceptor key is registered, hand the routes to the engine, run
   * the start hooks, start listening, log the address and run the ready
   * hooks. If any step fails, the app is stopped (its container disposed),
   * waiting at most `stopTimeout` for requests in flight, and the error is
   * rethrown; an error while stopping it is logged. An app starts once.
   */
  async start(options: ListenOptions = {}): Promise<ApplicationAddress> {
    this.#assertConfiguring('start');
    this.#state = 'starting';
    const starting = this.#start(options);
    this.#starting = starting;
    try {
      return await starting;
    } catch (error) {
      await this.#shutdown(false, this.#stopTimeout).catch(
        (failure: unknown) => {
          this.log.error('Stopping after a failed start failed:', failure);
        },
      );
      throw error;
    } finally {
      // Tracking the context slows every promise on some Node.js versions.
      this.#hook.disable();
    }
  }

  /**
   * Run a hook that starting (`start`: start and ready hooks) or stopping
   * (`stop`: stopping and stopped hooks) waits for, so that `stop` can tell it
   * is called by one.
   */
  async #runHook(kind: 'start' | 'stop', hook: () => unknown): Promise<void> {
    const state = { kind, running: true };
    try {
      await this.#hook.run(state, hook);
    } finally {
      state.running = false;
    }
  }

  async #start(options: ListenOptions): Promise<ApplicationAddress> {
    const config = await readEntries(
      this.#config,
      mergeConfig(this.#configSource),
    );
    for (const [key, value] of config) this.container.value(key, value);
    this.#trace(() => `Read ${String(config.size)} configuration entries`);
    const scopeKeys = [
      this.#engine.requestKey,
      this.#engine.responseKey,
      RequestLog,
      ...this.#scopeKeys,
    ];
    await this.container.build({
      scopeKeys,
      buildScoped: this.#buildScoped,
    });
    this.#trace(() =>
      this.#buildScoped
        ? 'Built the container, scoped services included'
        : 'Built the container',
    );
    const appInterceptors = this.#routeScope.interceptors.flat();
    assertKeysRegistered(
      this.#table.routes,
      appInterceptors,
      this.container,
      scopeKeys,
    );
    const responses = new ResponseChecker(this.#onMismatch, this.log);
    const pipeline = new RequestPipeline(
      this.#engine,
      this.container,
      this.#onResponse,
      this.log,
      responses,
    );
    for (const route of this.#table.routes) {
      const interceptors = route.interceptors.flat();
      this.#trace(() => {
        const count = interceptors.length;
        return `Route ${route.method} ${route.path.text}${count === 0 ? '' : `, with ${String(count)} interceptor${count === 1 ? '' : 's'}`}`;
      });
      const prepared = pipeline.prepare({
        handler: route.handler,
        interceptors,
        input: route.info,
        exceptions: route.exceptions,
      });
      this.#engine.route({
        method: route.method,
        path: route.path,
        ...(route.options === undefined
          ? {}
          : { options: route.options as never }),
        handle: (exchange) => pipeline.handle(prepared, exchange),
      });
    }
    // Unmatched requests go through the app's own interceptors and
    // exception handlers to a 404, or a 405 where another method has a route; so do those the engine refused, to the
    // engine's error.
    const unmatched = (handler: (call: Call) => never) =>
      pipeline.prepare({
        handler,
        interceptors: appInterceptors,
        input: {},
        exceptions: this.#routeScope.exceptions,
      });
    const missing = unmatched(({ method, path }) => {
      throw notFound(method, this.#table.methodsFor(path));
    });
    this.#engine.fallback((exchange, error) =>
      pipeline.handle(
        error === undefined
          ? missing
          : unmatched(() => {
              throw error;
            }),
        exchange,
      ),
    );
    // Start hooks run once the engine has accepted every route, so a path it
    // refuses fails `start` before they have any effect; nothing listens yet.
    this.#hooksStarted = true;
    this.#traceHooks('start', this.#onStart);
    for (const hook of this.#onStart) await this.#runHook('start', hook);
    const address = withUrl(
      await this.#engine.start({ ...options, log: this.log }),
    );
    this.#state = 'started';
    this.log.info(`Listening on ${address.url}`);
    this.#traceHooks('ready', this.#onReady);
    for (const hook of this.#onReady) {
      await this.#runHook('start', () => hook(address));
    }
    return address;
  }

  /**
   * Log `message()` at trace, building it only when trace is on. Best
   * effort: a logger that throws never fails starting or stopping.
   */
  #trace(message: () => string): void {
    try {
      if (levelEnabled(this.log, 'trace')) this.log.trace(message());
    } catch {
      // Tracing is not worth failing for.
    }
  }

  #traceHooks(kind: string, hooks: readonly unknown[]): void {
    if (hooks.length === 0) return;
    this.#trace(
      () =>
        `Running ${String(hooks.length)} ${kind} hook${hooks.length === 1 ? '' : 's'}`,
    );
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
   * bounds the wait for requests in flight: after that many milliseconds
   * the engine closes their connections; `Infinity` waits for them all. Their handlers may still be running when the
   * container is then disposed, so services they use can fail with
   * `DisposedError`; the client has lost the response either way.
   */
  stop(options: StopOptions = {}): Promise<void> {
    const hook = this.#hook.getStore();
    if (hook?.running === true && hook.kind === 'stop') {
      const refused: Promise<void> = Promise.reject(
        new ApplicationError(
          'A stopping or stopped hook cannot wait for the application to stop: stop waits for the hook to finish. It is stopping already, so leave the call out.',
        ),
      );
      // Only waiting is a mistake: `void app.stop()` does no harm here.
      refused.catch(() => undefined);
      return refused;
    }
    if (hook?.running === true) {
      return Promise.reject(
        new ApplicationError(
          'A start or ready hook cannot stop the application: stop waits for the hook to finish. Throw from the hook to stop it.',
        ),
      );
    }
    const timeout = options.timeout ?? this.#stopTimeout;
    const invalid = timeoutError(timeout);
    if (invalid !== undefined) return Promise.reject(invalid);
    return this.#shutdown(true, timeout);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.stop();
  }

  #shutdown(waitForStart: boolean, timeout: number): Promise<void> {
    this.#stopping ??= (async () => {
      if (waitForStart && this.#starting !== undefined) {
        // A failed start stops the app itself; nothing is left to wait on.
        await this.#starting.catch(() => undefined);
      }
      const errors: unknown[] = [];
      const limited = timeout <= LONGEST_TIMER;
      if (this.#state === 'started') {
        if (!this.#stoppingRan) {
          this.#stoppingRan = true;
          this.#traceHooks('stopping', this.#onStopping);
          for (const hook of this.#onStopping.toReversed()) {
            try {
              await this.#runHook('stop', hook);
            } catch (error) {
              errors.push(error);
            }
          }
        }
        this.#stopController.abort(stoppingError());
        this.#trace(() =>
          !limited
            ? 'Stopping the engine'
            : `Stopping the engine, waiting at most ${String(timeout)}ms for requests in flight`,
        );
        try {
          // Async, so a synchronous throw also arrives after `#stopping` is set.
          await (async () => {
            await this.#engine.stop(limited ? { timeout } : {});
          })();
        } catch (error) {
          // Requests may still be running: keep the container, and let a
          // later `stop` try again.
          this.#stopping = undefined;
          if (errors.length > 0) {
            throw new AggregateError(
              [error, ...errors],
              'Stopping the application failed.',
              { cause: error },
            );
          }
          throw error;
        }
      } else if (this.#hooksStarted) {
        // A failed start: the engine may hold what a start hook set up on
        // it, such as plugins it loaded.
        try {
          await this.#engine.stop(limited ? { timeout } : {});
        } catch (error) {
          errors.push(error);
        }
      }
      // For an app that never served a request too.
      this.#stopController.abort(stoppingError());
      if (this.#hooksStarted) {
        this.#traceHooks('stopped', this.#onStopped);
        for (const hook of this.#onStopped.toReversed()) {
          try {
            await this.#runHook('stop', hook);
          } catch (error) {
            errors.push(error);
          }
        }
      }
      this.#state = 'stopped';
      this.#trace(() => 'Disposing the container');
      await this.container.dispose().catch((error: unknown) => {
        errors.push(error);
      });
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, 'Stopping the application failed.');
      }
    })().finally(() => {
      this.#hook.disable();
    });
    return this.#stopping;
  }

  #assertConfiguring(action: string): void {
    if (this.#state !== 'configuring') {
      throw new ApplicationError(
        `Cannot ${action}: the application is ${this.#state}.`,
      );
    }
  }
}

/** The error for a request no route matched, on a path whose routes answer `allowed`. */
function notFound(method: string, allowed: readonly string[]): HttpError {
  // Nothing has the path, or the engine passed on what its route left.
  if (allowed.length === 0 || allowed.includes(method)) {
    return new HttpError(404);
  }
  return new HttpError(405, undefined, {
    headers: { allow: allowed.join(', ') },
  });
}

/** How long `stop` waits for requests in flight, unless told otherwise. */
const STOP_TIMEOUT = 10_000;
/** The most a timer takes: Node.js runs one with a longer delay at once. */
const LONGEST_TIMER = 2 ** 31 - 1;

/** What is wrong with `timeout`, unless it is a number of milliseconds (`Infinity` included). */
function timeoutError(timeout: unknown): ApplicationError | undefined {
  if (typeof timeout === 'number' && timeout >= 0) return undefined;
  return new ApplicationError(
    `A stop timeout must be a number of milliseconds, or Infinity, not ${String(timeout)}.`,
  );
}

/**
 * `app.stopSignal`'s reason. Work it cuts short rejects with it, as `fetch`
 * does, and the request is then answered with a `503`.
 */
function stoppingError(): HttpError {
  return new HttpError(503, 'The server is stopping.');
}

/** `mode`, if it is a `ResponseMismatch`. */
function checkMismatch(mode: unknown): ResponseMismatch {
  if (mode === 'warn' || mode === 'throw') return mode;
  throw new ApplicationError(
    `onResponseMismatch must be 'throw' or 'warn', not ${String(mode)}.`,
  );
}
