import { AsyncLocalStorage } from 'node:async_hooks';
import { setMaxListeners } from 'node:events';
import type {
  HttpApp,
  HttpEngine,
  ListenOptions,
  StopOptions,
} from '../engine/contract.js';
import { ApplicationError } from '../errors.js';
import { HttpError } from '../http/problem.js';
import { withUrl, type ApplicationAddress } from './address.js';
import { trace, type Logger } from './log.js';
import type { LifecycleHook, ReadyHook } from './routing/module.js';

type State = 'configuring' | 'starting' | 'started' | 'stopped';

/** What an application's lifecycle starts and stops. */
export interface LifecycleParts {
  readonly engine: HttpEngine;
  readonly log: Logger;
  /** How long to wait for requests in flight, unless `stop` is told otherwise. */
  readonly stopTimeout: number | undefined;
  /** Make everything ready but the engine: runs before the start hooks. */
  prepare(): Promise<HttpApp>;
  /** Close what `prepare` made: runs last. */
  dispose(): Promise<void>;
}

/**
 * Starts and stops an application, in order, once each: what it is made of,
 * its hooks and its engine. `Application` documents what users see of it.
 */
export class Lifecycle {
  readonly #parts: LifecycleParts;
  readonly #stopTimeout: number;
  readonly #onStart: LifecycleHook[] = [];
  readonly #onReady: ReadyHook[] = [];
  readonly #onStopping: LifecycleHook[] = [];
  readonly #onStopped: LifecycleHook[] = [];
  readonly #stopController = new AbortController();
  #state: State = 'configuring';
  /** Whether `start` ran the start hooks, so `stop` runs the stopped hooks. */
  #hooksStarted = false;
  /** Whether `stop` ran the stopping hooks, so a retried `stop` doesn't run them again. */
  #stoppingRan = false;
  #starting: Promise<unknown> | undefined;
  /** The hook the current code runs in, to refuse a `stop` that would wait for itself. */
  readonly #hook = new AsyncLocalStorage<{
    readonly kind: 'start' | 'stop';
    running: boolean;
  }>();
  #stopping: Promise<void> | undefined;

  constructor(parts: LifecycleParts) {
    this.#parts = parts;
    this.#stopTimeout = parts.stopTimeout ?? STOP_TIMEOUT;
    const invalid = timeoutError(this.#stopTimeout);
    if (invalid !== undefined) throw invalid;
    // Each request in flight may listen to it.
    setMaxListeners(0, this.stopSignal);
  }

  /** Aborts as the engine is told to stop. */
  get stopSignal(): AbortSignal {
    return this.#stopController.signal;
  }

  /** Throw if the application started: it can't `action` any more. */
  assertConfiguring(action: string): void {
    if (this.#state !== 'configuring') {
      throw new ApplicationError(
        `Cannot ${action}: the application is ${this.#state}.`,
      );
    }
  }

  onStart(hook: LifecycleHook): void {
    this.assertConfiguring('add a start hook');
    this.#onStart.push(hook);
  }

  onReady(hook: ReadyHook): void {
    this.assertConfiguring('add a ready hook');
    this.#onReady.push(hook);
  }

  onStopping(hook: LifecycleHook): void {
    this.assertConfiguring('add a stopping hook');
    this.#onStopping.push(hook);
  }

  onStopped(hook: LifecycleHook): void {
    this.assertConfiguring('add a stopped hook');
    this.#onStopped.push(hook);
  }

  async start(options: ListenOptions): Promise<ApplicationAddress> {
    this.assertConfiguring('start');
    this.#state = 'starting';
    const starting = this.#start(options);
    this.#starting = starting;
    try {
      return await starting;
    } catch (error) {
      await this.#shutdown(false, this.#stopTimeout).catch(
        (failure: unknown) => {
          this.#parts.log.error(
            { err: failure },
            'Stopping after a failed start failed',
          );
        },
      );
      throw error;
    } finally {
      // Tracking the context slows every promise on some Node.js versions.
      this.#hook.disable();
    }
  }

  async #start(options: ListenOptions): Promise<ApplicationAddress> {
    const { engine, log } = this.#parts;
    const app = await this.#parts.prepare();
    this.#hooksStarted = true;
    this.#traceHooks('start', this.#onStart);
    for (const hook of this.#onStart) await this.#runHook('start', hook);
    const address = withUrl(await engine.start(app, options));
    this.#state = 'started';
    log.info(`Listening on ${address.url}`);
    this.#traceHooks('ready', this.#onReady);
    for (const hook of this.#onReady) {
      await this.#runHook('start', () => hook(address));
    }
    return address;
  }

  stop(options: StopOptions): Promise<void> {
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
            await this.#parts.engine.stop(limited ? { timeout } : {});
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
          await this.#parts.engine.stop(limited ? { timeout } : {});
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
      await this.#parts.dispose().catch((error: unknown) => {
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

  #traceHooks(kind: string, hooks: readonly unknown[]): void {
    if (hooks.length === 0) return;
    this.#trace(
      () =>
        `Running ${String(hooks.length)} ${kind} hook${hooks.length === 1 ? '' : 's'}`,
    );
  }

  #trace(message: () => string): void {
    trace(this.#parts.log, message);
  }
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
