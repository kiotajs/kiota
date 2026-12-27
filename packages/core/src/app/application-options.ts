import type { Container, Resolver } from '../di/index.js';
import type { ConfigSources } from './config.js';
import type { Logger } from './log.js';
import type { ResponseMismatch } from './request/responses.js';

/** Options for `new Application(engine, options)`. */
export interface ApplicationOptions {
  /** The container to use. Defaults to a new one. The application disposes it on `stop`. */
  readonly container?: Container;
  /**
   * How long `stop` waits, in milliseconds, for requests in flight before
   * the engine closes their connections. Defaults to `10_000`;
   * `Infinity` waits for as long as they take. `stop({ timeout })`
   * overrides it.
   */
  readonly stopTimeout?: number;
  /**
   * The largest request body the app reads, for `call.readBody`, `body`
   * schemas and `call.readRawBody`: a number of bytes, or text such as
   * `'10mb'`. A larger one is answered with a `413`. Defaults to `'1mb'`; a
   * route's own `bodyLimit` option replaces it.
   */
  readonly bodyLimit?: number | string;
  /**
   * The proxies in front of the app, such as a load balancer: their
   * addresses, subnets such as `'10.0.0.0/8'`, or the names `'loopback'`,
   * `'linklocal'` (169.254.0.0/16, fe80::/10) and `'uniquelocal'` (the
   * private networks). For a request that comes from one, `call.client` is
   * what its `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`
   * headers say; anybody else's are ignored. So the proxy must set each of
   * them, or remove it: what it passes on from the client counts too.
   * Defaults to none.
   *
   * For a list that comes from the configuration, give a function of the
   * container, such as `(container) => container.get(Settings).PROXIES`. It
   * runs once as the app starts, when the container is built and before the
   * start hooks.
   */
  readonly trustProxy?:
    readonly string[] | ((container: Resolver) => readonly string[]);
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
   * it under `LoggerKey`. Defaults to `consoleLogger()`,
   * which writes `debug` and above to `console`, in tests too; pass
   * `testLogger()` (@kiotajs/testing) to record what a test logs.
   */
  readonly log?: Logger;
  /**
   * What to do with a body that doesn't match the schema its route's
   * `responses` give for the status, or that goes out with a success they
   * don't document though they document another. Defaults to `'throw'`: the request fails
   * with `ResponseValidationError`, as if the handler had thrown it, so nothing
   * the schema doesn't allow goes out. `'warn'` logs it to `log` and sends the
   * body as it is, unlisted fields included. A function
   * (`ResponseMismatchHandler`) decides for each one: throw the error it gets,
   * or return what to send instead. A body that matches is sent as the schema
   * returns it either way: defaults and transforms applied, and fields a
   * `z.object` doesn't list dropped, so they can't leak. The body is checked as
   * the client gets it, in its JSON form, so a `Date` is checked as its ISO
   * string.
   */
  readonly onResponseMismatch?: ResponseMismatch;
}
