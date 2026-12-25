import type { Container, Key } from '../../di/index.js';
import type { ApplicationAddress } from '../address.js';
import type { ConfigKey } from '../config.js';
import type { Logger } from '../log.js';
import type { RouteInfo } from '../request/contract.js';
import type { ResponseHook } from '../request/handlers.js';
import type { RouteGroup } from './route-group.js';

/** Runs as the application starts or stops. */
export type LifecycleHook = () => unknown;

/** Runs once the engine listens, with the address it listens on. */
export type ReadyHook = (address: ApplicationAddress) => unknown;

/**
 * What a module sees of the application: everything used to set it up,
 * nothing to start or stop it.
 */
export interface ApplicationSetup extends RouteGroup {
  /**
   * The routes added so far, in order, with their full paths, input
   * schemas and documentation (merged with their groups'), for tools that
   * describe the app, such as `@kiotajs/openapi`. Read it in an `onStart`
   * hook to see every route.
   */
  routes(): readonly RouteInfo[];
  /** Register the app's services here. */
  readonly container: Container;
  /** Where the app reports; services get it from the container as `LoggerKey`. */
  readonly log: Logger;
  /**
   * Aborts as the app stops: after the `onStopping` hooks, as the engine
   * begins to wait for the requests in flight. End long responses then,
   * such as event streams and long polls, since `stop` waits for them until
   * its timeout. Its `reason` is an `HttpError` 503, which answers a request
   * whose work rejects with it. Services get it from the container as
   * `StopSignalKey`.
   */
  readonly stopSignal: AbortSignal;
  /**
   * Register the configuration `key` stands for, read from the app's
   * config source (`ApplicationOptions.config`, by default `process.env`)
   * and checked against the key's schema (only its `section` of the source,
   * when it has one) as the app starts, before the container is built.
   * Services take it as a dependency like any value. If any configuration
   * is invalid, `start` fails with one `ConfigError` listing every problem.
   * The value is frozen: its plain objects and arrays can't be changed.
   * Registering the same key again does nothing, so modules that share a
   * setting can each register it.
   */
  config(key: ConfigKey<unknown>): this;
  /**
   * Name a key that an interceptor gives each request's scope with
   * `call.scope.value`, such as the signed-in user, as the module that adds
   * the interceptor knows it. `start` then counts the key as provided by
   * every request scope, so a scoped service that depends on it, or an alias
   * to it, isn't reported as missing it. The engine's request and response
   * keys are always counted. Declaring a key twice is harmless.
   */
  declareScopeValue(key: Key): this;
  /**
   * Run `hook` as the app starts: once the configuration is read, the
   * container built and the routes handed to the engine, before the
   * engine listens, so no request arrives before it is done. Set up the
   * engine from configuration here, such as Express middleware whose
   * options (CORS origins, say) come from `app.config`: `ExpressEngine`
   * adds the routes to Express as it starts listening, after these hooks;
   * add Express error handlers in `onReady`, after the routes. Hooks run
   * in the order they were added; if one fails, the app doesn't start.
   */
  onStart(hook: LifecycleHook): this;
  /**
   * Run `hook` once the engine listens, with its address: announce the app,
   * register it with service discovery, mark it ready. Requests may
   * already arrive. Hooks run in the order they were added; if one fails,
   * the app stops and `start` rejects.
   */
  onReady(hook: ReadyHook): this;
  /**
   * Run `hook` as a started app begins to stop, before the engine stops, so
   * requests are still served: mark the app not ready, and wait for load
   * balancers to notice. Hooks run in reverse order of adding; a failing
   * one doesn't stop the others or the shutdown, and its error is rethrown
   * by `stop`.
   */
  onStopping(hook: LifecycleHook): this;
  /**
   * Run `hook` as a started app stops: after the engine has stopped (no
   * request is running), before the container is disposed (services still
   * work). Hooks run in reverse order of adding; a failing one doesn't stop
   * the others or the disposal, and its error is rethrown by `stop`.
   */
  onStopped(hook: LifecycleHook): this;
  /**
   * Run `hook` once each request is answered, unmatched ones included, with
   * the status sent and the error thrown, if any. Unlike an interceptor, it
   * sees the response the exception handlers made. It runs before the
   * request's scope is disposed, in the order added; an error it throws
   * is logged.
   */
  onResponse(hook: ResponseHook): this;
}

/**
 * A piece of an application: it registers the services, routes and
 * interceptors of one feature. A plugin with settings is a function that
 * takes them and returns a module.
 *
 * It fits an app on any engine. One that needs the engine itself, such as to
 * add Express middleware, takes it, or its `express`, as an argument like
 * any other setting.
 */
export type Module = (app: ApplicationSetup) => void;
