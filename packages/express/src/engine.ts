import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  HttpError,
  Token,
  type HttpEngine,
  type ListenOptions,
  type Module,
  type Routes,
  type StopOptions,
} from '@kiotajs/core';
import type { BodySource, HttpApp, ListenAddress } from '@kiotajs/core/engine';
import {
  NodeExchange,
  NodeServer,
  type CreateServer,
} from '@kiotajs/core/node';

/** The current request, in each request's scope. */
export const ExpressRequest: Token<Request> = new Token<Request>(
  'express.Request',
);
/** The current response, in each request's scope. */
export const ExpressResponse: Token<Response> = new Token<Response>(
  'express.Response',
);

/**
 * `Module<ExpressEngine>`: a module that uses Express's request and
 * response types, and the `ExpressEngine` itself as `app.engine`, such as
 * to add middleware to `app.engine.express`.
 */
export type ExpressModule = Module<ExpressEngine>;

/**
 * `Routes<Prefix, ExpressEngine>`: routes under `Prefix`, with Express's
 * request and response types, such as the argument of a function that adds
 * a group's routes from a file of its own, `ExpressRoutes<'/admin'>`.
 */
export type ExpressRoutes<Prefix extends string = ''> = Routes<
  Prefix,
  ExpressEngine
>;

/** Options for `new ExpressEngine(options)`. */
export interface ExpressEngineOptions {
  /**
   * The Express app to serve, set up as you like (settings, middleware,
   * static files). The application's routes are added to it on `start`.
   * Defaults to a new app that doesn't send `X-Powered-By`. An app you pass
   * is used as it is. Neither needs a body parser for JSON: see
   * `ExpressEngine`.
   */
  readonly express?: Express;
  /**
   * Makes the server the app listens with, called once as the engine
   * starts: pass `listener` to `createServer` of `node:https` for TLS, or
   * set the server's timeouts and `upgrade` handler. Return it without
   * listening. Defaults to `createServer` of `node:http`.
   */
  readonly createServer?: CreateServer;
}

/**
 * Serves an `Application` with Express 5.
 *
 * The Express app runs first: its middleware, then the application's route
 * for the request, if it has one, and whatever was added to the app after
 * it started. A request nothing answered goes back to the application, for
 * its `404`, as do the errors no error-handling middleware answered.
 *
 * The application reads the body itself, when a handler or a schema first
 * asks for it. Where middleware parsed it before, it reads `request.body`.
 *
 * An error the application has no answer for goes to Express's error
 * handling, so an error-handling middleware added to `express` can answer
 * it. Without one it is sent as Problem Details, a `500` unless the error
 * says otherwise, and logged to the application's `log`.
 */
export class ExpressEngine implements HttpEngine<Request, Response> {
  readonly requestKey: Token<Request> = ExpressRequest;
  readonly responseKey: Token<Response> = ExpressResponse;
  /** The Express app, for anything the application doesn't cover. */
  readonly express: Express;
  readonly #server: NodeServer;
  /** The application, once started. */
  #app: HttpApp<Request, Response> | undefined;
  /** Requests whose error the application left to Express: it had its turn. */
  readonly #left = new WeakSet<Request>();

  constructor(options: ExpressEngineOptions = {}) {
    this.express = options.express ?? defaultApp();
    this.#server = new NodeServer(options.createServer);
  }

  /**
   * The HTTP server, from when it listens (so in `onReady` hooks) until the
   * engine stops: for its timeouts, or an `upgrade` listener such as a
   * WebSocket server's. `stop` waits for upgraded connections too, until
   * its timeout, so close them in an `onStopping` hook.
   */
  get server(): Server | undefined {
    return this.#server.server;
  }

  /**
   * Add the application to `express`, after what was added before now, such
   * as in an `onStart` hook, and listen.
   */
  start(
    app: HttpApp<Request, Response>,
    options: ListenOptions,
  ): Promise<ListenAddress> {
    if (this.#app === undefined) {
      this.express.use((request, response, next) => {
        this.#route(this.#app ?? app, request, response, next);
      });
    }
    this.#app = app;
    return this.#server.listen((message, serverResponse) => {
      const request = message as Request;
      const response = serverResponse as Response;
      this.express(request, response, (error?: unknown) => {
        // `null` once middleware called `next('router')`.
        this.#finish(app, request, response, error ?? undefined);
      });
    }, options);
  }

  stop(options: StopOptions = {}): Promise<void> {
    return this.#server.stop(options.timeout);
  }

  /** Answer a request with the application's route for it, or pass it on. */
  #route(
    app: HttpApp<Request, Response>,
    request: Request,
    response: Response,
    next: NextFunction,
  ): void {
    const params = app.match(request.method, request.url);
    if (params === undefined) {
      next();
      return;
    }
    request.params = params;
    const exchange = new ExpressExchange(request, response);
    app.handle(exchange).catch((error: unknown) => {
      // The client has its whole response: Express would cut the connection.
      if (response.writableEnded) return app.fail(exchange, error);
      this.#left.add(request);
      next(error);
    });
  }

  /** Have the application answer what everything in the Express app left. */
  #finish(
    app: HttpApp<Request, Response>,
    request: Request,
    response: Response,
    error: unknown,
  ): void {
    const exchange = new ExpressExchange(request, response);
    if (response.headersSent || this.#left.has(request)) {
      // Middleware that answered may have called `next` too.
      if (response.headersSent && error === undefined) return;
      void app.fail(exchange, error ?? new HttpError(404));
      return;
    }
    app
      .handleUnmatched(exchange, error)
      .catch((unanswered: unknown) => app.fail(exchange, unanswered));
  }
}

/** One Express request and response: `NodeExchange`, with the body as middleware parsed it. */
class ExpressExchange extends NodeExchange<Request, Response> {
  override get body(): BodySource | undefined {
    const parsed: unknown = this.request.body;
    const kept = rawBodies.get(this.request);
    if (parsed === undefined && kept === undefined) return super.body;
    const bytes = kept === undefined ? undefined : [kept];
    return { parsed, bytes, decoded: false };
  }
}

const rawBodies = new WeakMap<IncomingMessage, Buffer>();

/**
 * A body parser's `verify` option that keeps the body's bytes for
 * `call.readRawBody`, such as to check a webhook's signature:
 * `express.urlencoded({ verify: keepRawBody })`. For the parsers you add
 * to an app of your own (`express.json`, `express.urlencoded`,
 * `express.text`); the application reads a body nothing parsed itself.
 * The bytes are kept as long as the request is. A parser gives them
 * decompressed, for a request with a `content-encoding`.
 */
export function keepRawBody(
  request: IncomingMessage,
  _response: ServerResponse,
  bytes: Buffer,
): void {
  rawBodies.set(request, bytes);
}

/** The app an engine serves when given none: a plain one, without `X-Powered-By`. */
function defaultApp(): Express {
  return express().disable('x-powered-by');
}
