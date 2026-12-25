import type { Key } from '../di/index.js';
import type { HttpError, Reply } from './http/reply.js';
import type { Logger } from './log.js';
import type { RoutePath } from './http/path.js';
import type { RequestView } from './http/request.js';

/** The HTTP methods an application can route. */
export type HttpMethod =
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

/**
 * The request object of the engine `E`, such as Express's `Request` for an
 * `ExpressEngine`: what `call.request` is in its handlers.
 */
export type RequestOf<E> =
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- only Req is wanted
  E extends HttpEngine<infer Req, infer _Res> ? Req : unknown;

/**
 * The response object of the engine `E`, such as Express's `Response` for
 * an `ExpressEngine`: what `call.response` is in its handlers.
 */
export type ResponseOf<E> =
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- only Res is wanted
  E extends HttpEngine<infer _Req, infer Res> ? Res : unknown;

/**
 * What a route's `engine` option holds for the engine `E`, such as
 * `FastifyRouteOptions` for a `FastifyEngine`: `never` for one that takes
 * none, and for code that works on any engine.
 */
export type EngineOptionsOf<E> = E extends {
  // `any`: whatever the engine's requests and responses are.
  route(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    route: EngineRoute<any, any, infer Options>,
  ): void;
}
  ? Options
  : never;

/** Where and how an engine listens. */
export interface ListenOptions {
  /** Defaults to `0`: any free port. Read the one chosen from the returned address. */
  readonly port?: number;
  /** Defaults to every interface. */
  readonly host?: string;
}

/** What the application passes to `HttpEngine.start`: where to listen, and where to report. */
export interface EngineStartOptions extends ListenOptions {
  /**
   * The application's logger. Report to it the errors the engine can't hand
   * back to anyone, such as one a route's `handle` rejected with after the
   * response was complete, or one the server answered with a `500`.
   */
  readonly log: Logger;
}

/** How an engine stops. */
export interface StopOptions {
  /**
   * How long to wait, in milliseconds, for requests in flight to finish
   * before closing their connections. Leave it out to wait for as long as
   * they take.
   */
  readonly timeout?: number;
}

/** Where an engine is listening, as its `start` resolves. */
export interface ListenAddress {
  /** The address it is bound to, such as `127.0.0.1` or `::`. */
  readonly host: string;
  /** The port: the one the system picked when `0` was asked for. */
  readonly port: number;
  /** Whether it serves HTTPS, so that the address's URL says so. Defaults to `false`. */
  readonly secure?: boolean;
}

/** Where an application listens, as `app.start` resolves and `onReady` hooks get it. */
export interface ApplicationAddress extends ListenAddress {
  /**
   * The address as a URL, such as `http://127.0.0.1:3000` or
   * `http://[::]:3000` (IPv6 hosts in brackets): for logging, or for
   * sending the app requests.
   */
  readonly url: string;
}

/** `address` with its URL. */
export function withUrl(address: ListenAddress): ApplicationAddress {
  const { host, port, secure } = address;
  const shown = host.includes(':') ? `[${host}]` : host;
  const scheme = secure === true ? 'https' : 'http';
  return { ...address, url: `${scheme}://${shown}:${String(port)}` };
}

/**
 * One request as an engine hands it to the application: the server's own
 * request and response objects, and what the application asks of them.
 * An engine makes one for each request and passes it to a route's
 * `handle` (or the fallback).
 */
export interface EngineExchange<Req = unknown, Res = unknown> {
  /** The server's request object: `call.request`, and the scope's `request` key. */
  readonly request: Req;
  /** The server's response object: `call.response`, and the scope's `response` key. */
  readonly response: Res;
  /**
   * The request's method, path, path parameters, query and headers, in
   * web-standard types, for the call's fields of the same names. Called at
   * most once, the first time one of them is read.
   */
  readRequest(): RequestView;
  /**
   * Read and parse the request's body (JSON as a value), or give `undefined`
   * when it has none. Called at most once, the first time `call.readBody` or
   * the route's `body` schema asks, so read nothing before: a request that
   * an interceptor refuses, or that no route matches, never has its body
   * parsed. Throw an `HttpError` for a body that can't be read, such as a
   * `400` for malformed JSON, a `413` for one too large, or a `415` for one
   * whose type the engine doesn't parse (`isJsonType` tells JSON); the
   * application answers it like any other.
   */
  readBody(): unknown;
  /**
   * The request body's bytes exactly as they arrived, such as for checking
   * a webhook's signature, an empty array when it has none, or `undefined`
   * when the engine can't give them. Called at most once, before or after
   * `readBody`, and not at all unless asked for. Optional: without it,
   * `call.readRawBody` rejects.
   */
  readRawBody?(): Uint8Array | undefined | Promise<Uint8Array | undefined>;
  /**
   * A signal that aborts when the client goes away before the response is
   * complete (it closed the connection, or `stop` closed it), for
   * `call.signal`. Once the response is complete it never aborts. Abort it
   * with a `DOMException` named `AbortError` as the reason. Called at most
   * once, the first time `call.signal` is read, which may be after the
   * client left: abort at once then. Optional: without it, `call.signal`
   * never aborts.
   */
  signal?(): AbortSignal;
  /**
   * Send a response, unless one was already sent: set `reply.status` (if
   * given) and `reply.headers` (replacing any of the same name; an array is
   * one header line for each value), then send `reply.body`: nothing when
   * `undefined`, a readable stream (Node.js or web) or a `Blob` as its bytes.
   * Send no body for a `HEAD` request. For a stream, resolve once it is
   * sent, reject if it fails, and destroy it if the client goes away. Not called when a handler responded itself: when it
   * returned `respondsItself`, or `undefined` once `headersSent` is true.
   */
  respond(reply: Reply): void | Promise<void>;
  /**
   * Whether the response has begun (headers sent). An error after that
   * can't be answered, so the application rethrows it from `handle`.
   */
  headersSent(): boolean;
  /**
   * The header `name` (any case) as already set on the response object, by
   * a handler or the server's own middleware, or `undefined`. The
   * application doesn't replace such a header with one from
   * `call.setHeader`, and adds those from `call.appendHeader` to it.
   * Optional: without it, the call's headers replace it.
   */
  getHeader?(name: string): string | readonly string[] | undefined;
  /** The response's status, as sent (or set so far), for `onResponse` hooks. */
  statusCode(): number;
  /**
   * Resolve once the response is complete, or its connection closed. The
   * application waits for it before running `onResponse` hooks and
   * disposing the request's scope, so a handler that responds itself later
   * (streaming, or in a callback) still has its scoped services. Resolve at
   * once for a response already complete.
   */
  finished(): Promise<void>;
}

/**
 * A route as the application hands it to an engine. `handle` runs the
 * application's side of a request (scope, interceptors, handler, response)
 * and rejects when any of it fails, for the engine to report its own way.
 * It can also reject after the response was sent, when disposing the
 * request's scope fails: report that without touching the response.
 */
export interface EngineRoute<
  Req = unknown,
  Res = unknown,
  Options extends object = never,
> {
  readonly method: HttpMethod;
  /**
   * The path to match, parsed: its `segments`, or its `encoded` text for a
   * server whose router compares URLs as they come and reads `/users/:id` and `/files/*path` the same way. It
   * matches ignoring case and one trailing slash (see `matchPath`).
   */
  readonly path: RoutePath;
  /**
   * The route's `engine` option, when it has one: settings only this engine
   * knows. Only the names in `HttpEngine.routeOptions` are let through.
   */
  readonly options?: Options;
  handle(exchange: EngineExchange<Req, Res>): Promise<void>;
}

/**
 * Runs the application for a request no route answered. Given an `error`,
 * it answers that instead of a `404`: for a request the server refused
 * itself, such as a `400` for a malformed path, so that it still passes
 * through the app's interceptors, exception handlers and response hooks.
 */
export type EngineFallback<Req = unknown, Res = unknown> = (
  exchange: EngineExchange<Req, Res>,
  error?: HttpError,
) => Promise<void>;

/**
 * The HTTP server under an `Application`. The application knows nothing of
 * the server it runs on: it hands the engine its routes, and the engine
 * hands each request back as an `EngineExchange`, through which the
 * application reads the request and responds. Any server can run an
 * application by implementing it, as `ExpressEngine` (@kiotajs/express)
 * and `FastifyEngine` (@kiotajs/fastify) do.
 *
 * `Req` and `Res` are the server's own request and response objects. Each
 * request's scope holds them under the `request` and `response` keys, so
 * scoped services can depend on them.
 */
export interface HttpEngine<Req = unknown, Res = unknown> {
  /** The key each request's scope holds the request under. */
  readonly requestKey: Key<Req>;
  /** The key each request's scope holds the response under. */
  readonly responseKey: Key<Res>;
  /**
   * Add a route. Called for every route as the application starts, before
   * its start hooks and `start`.
   * Requests go to the first route added that matches. A `GET` route also
   * answers `HEAD` requests, without a body.
   */
  route(route: EngineRoute<Req, Res>): void;
  /**
   * What a route's `engine` option may set, such as `['config']`: any other
   * name is refused as the route is added, and every name when this is left
   * out. The type of the option is the one `route` takes, such as
   * `route(route: EngineRoute<Req, Res, MyRouteOptions>): void`.
   */
  readonly routeOptions?: readonly string[];
  /**
   * Run `handle` for every request nothing else answered: no route, and
   * none of the server's own handling (such as automatic `OPTIONS`
   * responses or middleware added later), and with an `HttpError` for a
   * request the server refused before a route could run, such as for a
   * malformed escape in the path. Called once as the application starts,
   * before `start`.
   */
  fallback(handle: EngineFallback<Req, Res>): void;
  /** Start listening, reporting to `options.log` from now on. */
  start(options: EngineStartOptions): Promise<ListenAddress>;
  /**
   * Stop accepting connections, and resolve once in-flight requests are
   * done. Close keep-alive connections as their requests end, so a client
   * that keeps one open (or keeps sending on it) can't hold `stop` open.
   * With `options.timeout`, close the connections still open after that
   * many milliseconds.
   *
   * Called after a start that failed too, in `start` or in an `onStart`
   * hook before it: then release what the engine holds, if anything.
   */
  stop(options?: StopOptions): Promise<void>;
}
