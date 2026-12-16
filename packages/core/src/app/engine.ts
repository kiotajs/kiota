import type { Key } from '../di/index.js';
import type { Reply } from './http.js';
import type { Logger } from './log.js';
import type { RequestView } from './request.js';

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
}

/** Where an application listens, as `app.start` resolves and `onReady` hooks get it. */
export interface EngineAddress extends ListenAddress {
  /**
   * The address as a URL, such as `http://127.0.0.1:3000` or
   * `http://[::]:3000` (IPv6 hosts in brackets): for logging, or for
   * sending the app requests.
   */
  readonly url: string;
}

/** `address` with its URL. */
export function withUrl({ host, port }: ListenAddress): EngineAddress {
  const shown = host.includes(':') ? `[${host}]` : host;
  return { host, port, url: `http://${shown}:${String(port)}` };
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
   * The request's body, parsed (JSON as a value), or `undefined` when it has
   * none. `call.readBody` and the route's `body` schema read it once and
   * check it.
   */
  readBody(): unknown;
  /**
   * The request body's bytes exactly as they arrived, such as for checking
   * a webhook's signature, an empty array when it has none, or `undefined`
   * when the engine didn't keep them. Optional: without it, `call.rawBody`
   * rejects.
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
   * given) and `reply.headers`, then send `reply.body` (nothing when
   * `undefined`). Not called when a handler responded itself: when it
   * returned `responded`, or `undefined` once `headersSent` is true.
   */
  respond(reply: Reply): void | Promise<void>;
  /**
   * Whether the response has begun (headers sent). An error after that
   * can't be answered, so the application rethrows it from `handle`.
   */
  headersSent(): boolean;
  /**
   * Whether the response already has the header `name` (any case), set on
   * the response object by a handler or the server's own middleware. The
   * application doesn't replace such a header with one from
   * `call.setHeader`. Optional: without it, `call.setHeader` wins.
   */
  hasHeader?(name: string): boolean;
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
export interface EngineRoute<Req = unknown, Res = unknown> {
  readonly method: HttpMethod;
  readonly path: string;
  handle(exchange: EngineExchange<Req, Res>): Promise<void>;
}

/**
 * The HTTP server under an `Application`. The application knows nothing of
 * the server it runs on: it hands the engine its routes, and the engine
 * hands each request back as an `EngineExchange`, through which the
 * application reads the request and responds. Any server can run an
 * application by implementing it, as `ExpressEngine` (@kiotajs/express)
 * does for Express.
 *
 * `Req` and `Res` are the server's own request and response objects. Each
 * request's scope holds them under the `request` and `response` keys, so
 * scoped services can depend on them.
 */
export interface HttpEngine<Req = unknown, Res = unknown> {
  /** The key each request's scope holds the request under. */
  readonly request: Key<Req>;
  /** The key each request's scope holds the response under. */
  readonly response: Key<Res>;
  /**
   * Add a route. Called for every route as the application starts, before
   * its start hooks and `start`; throw for a path the engine can't serve.
   */
  route(route: EngineRoute<Req, Res>): void;
  /**
   * Run `handle` for every request nothing else answered: no route, and
   * none of the server's own handling (such as automatic `OPTIONS`
   * responses or middleware added later). Called once as the application
   * starts, before `start`.
   */
  fallback(handle: (exchange: EngineExchange<Req, Res>) => Promise<void>): void;
  /** Start listening, reporting to `options.log` from now on. */
  start(options: EngineStartOptions): Promise<ListenAddress>;
  /**
   * Stop accepting connections, and resolve once in-flight requests are
   * done. Close keep-alive connections as their requests end, so a client
   * that keeps one open (or keeps sending on it) can't hold `stop` open.
   * With `options.timeout`, close the connections still open after that
   * many milliseconds.
   */
  stop(options?: StopOptions): Promise<void>;
}
