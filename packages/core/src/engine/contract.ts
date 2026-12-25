import type { Key } from '../di/index.js';
import type { BodyRequest } from '../http/body.js';
import type { EncodedResponse } from '../http/encode.js';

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

/** Where an engine listens. */
export interface ListenOptions {
  /** Defaults to `0`: any free port. Read the one chosen from the returned address. */
  readonly port?: number;
  /** Defaults to every interface. */
  readonly host?: string;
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

/**
 * One request and its response, as an engine hands them to the application:
 * the request as it came, and a way to send the response the application
 * decided on. An engine makes one for each request. A class suits it, with
 * getters for what most requests never ask for, such as `headers`.
 */
export interface HttpExchange<
  Req = unknown,
  Res = unknown,
> extends BodyRequest {
  /** The server's own request object: `call.request`, which the scope holds under `requestKey`. */
  readonly request: Req;
  /** The server's own response object: `call.response`, which the scope holds under `responseKey`. */
  readonly response: Res;
  /** The method, in capitals, such as `GET`. */
  readonly method: string;
  /** The URL as it came, such as `/users/7?page=2`. */
  readonly url: string;
  /** Read at most once, when something asks for a header. */
  readonly headers: Headers;
  /**
   * The body, unread, or `undefined` for a request without one. Read
   * nothing before the application does: a request it refuses, or has no
   * route for, never has its body read.
   */
  readonly body: BodyRequest['body'];
  /**
   * Aborts when the client goes away before the response is complete: it
   * closed the connection, or `stop` closed it. The reason is a
   * `DOMException` named `AbortError`. Once the response is complete it
   * never aborts. Read at most once, which may be after the client left: it
   * has aborted then.
   */
  readonly signal: AbortSignal;
  /** The status the response has so far, or was sent with: 200 unless something set another. */
  readonly status: number;
  /** Whether the response has begun, so that it is too late to answer otherwise. */
  readonly headersSent: boolean;
  /**
   * The header `name` (in lower case) as the response has it so far, such
   * as one the server's middleware set.
   */
  header(name: string): string | readonly string[] | undefined;
  /**
   * Send `response` exactly: its status, its headers in place of any the
   * response has by those names, and its body, or none. Called at most once,
   * and not once `headersSent` is true. For a stream, send the status and
   * headers with its first chunk, so that one that fails before it can still
   * be answered otherwise: reject then, and when it fails later. Resolve once
   * it is sent. Destroy it, and resolve, when the client goes away.
   */
  send(response: EncodedResponse): Promise<void>;
  /**
   * Resolve once the response is complete or its connection closed, at once
   * after either. The application waits for it before it disposes the
   * request's scope, so a handler that responds itself later still has its
   * services.
   */
  finished(): Promise<void>;
  /**
   * Close the connection of a response that began and can't be completed,
   * so that the client sees it is cut short. `false` when it is complete:
   * then do nothing.
   */
  cut(): boolean;
}

/** The application, as an engine sees it. */
export interface HttpApp<Req = unknown, Res = unknown> {
  /**
   * The path parameters of the route that answers a request, or `undefined`
   * when none does, for an engine whose server has routes of its own too:
   * those can answer it then.
   */
  match(
    method: string,
    url: string,
  ): Readonly<Record<string, string>> | undefined;
  /**
   * Answer a request, from its interceptors to its response hooks: with the
   * route that matches it, or as `handleUnmatched` does.
   *
   * Rejects with an error nothing in the application answered. Give it to
   * the server's own error handling, if it has any, and at the end to
   * `fail`.
   */
  handle(exchange: HttpExchange<Req, Res>): Promise<void>;
  /**
   * Answer a request without a route, even when one matches it: for what the
   * server's own routes and middleware left, or refused. The app's
   * interceptors run, then it is `error`, one the server had with it,
   * answered as if a handler threw it; or else a `404`, a `405` for a path
   * with other methods, or the answer to `OPTIONS`. Rejects as `handle`
   * does.
   */
  handleUnmatched(
    exchange: HttpExchange<Req, Res>,
    error?: unknown,
  ): Promise<void>;
  /**
   * End a request with an error nothing answered: Problem Details with the
   * error's own error status, or `500`. When the response has begun, its
   * connection is cut. The error is logged, unless it is the client's. Never
   * rejects.
   */
  fail(exchange: HttpExchange<Req, Res>, error: unknown): Promise<void>;
}

/**
 * The HTTP server under an `Application`. It moves requests and responses
 * between a server and the application, which decides what they mean: the
 * route, the errors, the body's rules, and each response's status, headers
 * and bytes. So an application behaves the same on every engine. Any server
 * can run one by implementing this, as `NodeEngine` (@kiotajs/core/node),
 * `ExpressEngine` (@kiotajs/express) and `FastifyEngine` (@kiotajs/fastify)
 * do.
 *
 * `Req` and `Res` are the server's own request and response objects. Each
 * request's scope holds them under `requestKey` and `responseKey`, so
 * scoped services can depend on them.
 */
export interface HttpEngine<Req = unknown, Res = unknown> {
  /** The key each request's scope holds the request under. */
  readonly requestKey: Key<Req>;
  /** The key each request's scope holds the response under. */
  readonly responseKey: Key<Res>;
  /** Start listening, and give each request to `app`. */
  start(app: HttpApp<Req, Res>, options: ListenOptions): Promise<ListenAddress>;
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
