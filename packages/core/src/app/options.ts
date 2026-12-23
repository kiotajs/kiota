import type { Container } from '../di/index.js';
import type { ConfigSources } from './config.js';
import type { Logger } from './log.js';
import type { ResponseValidation } from './request/responses.js';

/** Options for `new Application(engine, options)`. */
export interface ApplicationOptions {
  /** The container to use. Defaults to a new one. The application disposes it on `stop`. */
  readonly container?: Container;
  /**
   * How long `stop` waits, in milliseconds, for requests in flight before
   * the engine closes their connections. Defaults to waiting for as long as
   * they take; `stop({ timeout })` overrides it.
   */
  readonly stopTimeout?: number;
  /**
   * Where `app.config` reads configuration from. Defaults to `process.env`;
   * pass an object in tests, such as `{ DATABASE_URL: 'memory:' }`, or a
   * list, such as `[fileSettings, process.env]`, merged as the app starts
   * so that a later source overrides an earlier one (see `mergeConfig`).
   */
  readonly config?: ConfigSources;
  /**
   * Where the app and its engine report: the address they listen on, and
   * errors no one else can answer. It is `app.log`, and the container holds
   * it under the `Log` key. Defaults to `consoleLogger()`,
   * which writes `debug` and above to `console`, in tests too; pass
   * `testLogger()` (@kiotajs/testing) to record what a test logs.
   */
  readonly log?: Logger;
  /**
   * Check what each route sends against the schema its `responses` give for
   * the status. A body that matches is sent as the schema returns it, in
   * every environment: defaults and transforms applied, and fields a
   * `z.object` doesn't list dropped, so they can't leak. The mode says what
   * a mismatch does: `'warn'` logs it to `log` and sends the body as it is;
   * `'throw'` fails the request with `ResponseValidationError`, as if the
   * handler had thrown it, so nothing the schema doesn't allow goes out.
   * The body is checked as the client gets it, in its JSON form, so a
   * `Date` is checked as its ISO string. Defaults to `'off'`: nothing is
   * checked, and bodies are sent as they are.
   */
  readonly responses?: ResponseValidation;
  /**
   * Extra checks, off by default, that catch mistakes the types can't:
   * turn them on in tests.
   */
  readonly checks?: ApplicationChecks;
}

/** `ApplicationOptions.checks`. */
export interface ApplicationChecks {
  /**
   * Also check the scoped services as the app starts: build each once, in
   * a throwaway scope disposed right after, with a stand-in for the
   * engine's request and response and for each `declareScopeValue` key.
   * A service that uses a stand-in while it is built (reads the request,
   * say) is skipped, since only a real request can build it. Off by
   * default, since building a scoped service may have side effects, such
   * as opening a connection.
   */
  readonly scoped?: boolean;
}
