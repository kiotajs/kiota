import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import {
  HttpError,
  Token,
  type HttpEngine,
  type HttpMethod,
  type Logger,
  type Module,
  type Reply,
  type RequestView,
  type Routes,
  type StopOptions,
} from '@kiotajs/core';
import type {
  EngineExchange,
  EngineRoute,
  EngineStartOptions,
  ListenAddress,
} from '@kiotajs/core/engine';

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
 * to add middleware to `app.engine.app`.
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
   * Defaults to a new app that parses JSON bodies and doesn't send
   * `X-Powered-By`. An app you pass is used as it is.
   */
  readonly app?: Express;
}

/**
 * Serves an `Application` with Express 5.
 *
 * A handler's return value is sent as text (strings, as `text/plain` unless
 * the handler set a type), as is (bytes: buffers, typed arrays and
 * `ArrayBuffer`s) or as JSON (anything else), with whatever status the
 * handler set (or `reply` gives). A handler that returns `responded`
 * responds itself. The application answers `HttpError`s and unmatched
 * requests itself; other errors go to Express's error handling, so add an
 * error-handling middleware to `app` to change how they look. Without one,
 * they are sent as Problem Details too: with their `4xx` status (such as
 * Express's for a malformed JSON body), or their `5xx` one or `500`, and
 * their message as `detail` only when they are marked `expose`. Server
 * errors, and errors after a response was complete (such as a request
 * scope failing to dispose), go to the application's `log`.
 */
export class ExpressEngine implements HttpEngine<Request, Response> {
  readonly request: Token<Request> = ExpressRequest;
  readonly response: Token<Response> = ExpressResponse;
  /** The Express app, for anything the application doesn't cover. */
  readonly app: Express;
  #log: Logger | undefined;
  #server: Server | undefined;
  #fallback: RequestHandler | undefined;
  /** The application's routes, added to `app` as the engine starts. */
  readonly #routes: (() => void)[] = [];
  /** Responses in progress, so `stop` can end their connections when they finish. */
  readonly #responses = new Set<ServerResponse>();
  /** The server while it stops: new responses close their connection. */
  #closing: Server | undefined;

  constructor(options: ExpressEngineOptions = {}) {
    this.app = options.app ?? defaultApp();
  }

  /** Report `error` to the application's log (set on `start`, before any request). */
  #report(message: string, error: unknown): void {
    (this.#log ?? console).error(message, error);
  }

  /**
   * Keep the route, and add it to `app` as the engine starts: middleware
   * added to `app` before then, such as in an `onStart` hook, runs before
   * every route. A path Express can't read throws now, not then.
   */
  route(route: EngineRoute<Request, Response>): void {
    const verb = method(route.method);
    // Express reads the path as a route is added: try it on a router of
    // its own, so a bad path fails here.
    express.Router()[verb](route.path, noop);
    const handler = this.#middleware((exchange) => route.handle(exchange));
    this.#routes.push(() => {
      this.app[verb](route.path, handler);
    });
  }

  /**
   * Runs `handle` once Express is done with a request without answering
   * it, so after every route and middleware (even ones added to `app`
   * later) and after Express's automatic `OPTIONS` responses.
   */
  fallback(
    handle: (exchange: EngineExchange<Request, Response>) => Promise<void>,
  ): void {
    this.#fallback = this.#middleware(handle);
  }

  #middleware(
    handle: (exchange: EngineExchange<Request, Response>) => Promise<void>,
  ): RequestHandler {
    return (req, res, next) => {
      handle(new ExpressExchange(req, res)).catch((error: unknown) => {
        // A complete response is the client's already; Express would cut
        // the connection. A partial one should be cut, so Express gets it.
        if (res.writableEnded) {
          this.#report('An error came after the response was sent:', error);
        } else next(error);
      });
    };
  }

  start(options: EngineStartOptions): Promise<ListenAddress> {
    if (this.#server !== undefined) {
      return Promise.reject(new Error('The Express engine already started.'));
    }
    this.#log = options.log;
    for (const add of this.#routes.splice(0)) add();
    return new Promise((resolve, reject) => {
      const listening = (error?: Error): void => {
        if (error !== undefined) {
          reject(error);
          return;
        }
        server.off('error', listening);
        this.#server = server;
        const { address, port } = server.address() as AddressInfo;
        resolve({ host: address, port });
      };
      const server = createServer((req, res) => {
        this.#serve(req, res);
      });
      server.once('error', listening);
      const port = options.port ?? 0;
      if (options.host === undefined)
        server.listen(port, () => {
          listening();
        });
      else
        server.listen(port, options.host, () => {
          listening();
        });
    });
  }

  /**
   * Run the Express app, then the fallback for what it left unanswered, and
   * answer the errors no error-handling middleware did.
   */
  #serve(req: IncomingMessage, res: ServerResponse): void {
    this.#track(res);
    const request = req as Request;
    const response = res as Response;
    const done = (error?: unknown): void => {
      this.#answerError(request, response, error);
    };
    this.app(request, response, (error?: unknown) => {
      if (error !== undefined || this.#fallback === undefined) {
        done(error);
        return;
      }
      this.#fallback(request, response, done);
    });
  }

  /**
   * Answer an error that reached the end of Express's handling, as
   * Problem Details: with its `4xx` status (`status` or `statusCode`), such
   * as Express's for a malformed JSON body or path, which is the client's
   * mistake and isn't logged; or with its `5xx` status, or `500`, logged.
   * The error's message is the `detail` only when it says it may be shown
   * (`expose`, as Express's errors do). An error after the response began
   * can't be answered: it is logged and the connection cut, so the client
   * sees the response is incomplete.
   */
  #answerError(request: Request, response: Response, error: unknown): void {
    if (error === undefined) {
      // Nothing answered and no fallback: only before the app started.
      if (!response.headersSent) {
        send(response, new HttpError(404).toReply());
      }
      return;
    }
    if (response.headersSent) {
      this.#report('A request failed after its response began:', error);
      request.socket.destroy();
      return;
    }
    const { status, statusCode, expose, message, headers } = (
      typeof error === 'object' && error !== null ? error : {}
    ) as {
      status?: unknown;
      statusCode?: unknown;
      expose?: unknown;
      message?: unknown;
      headers?: unknown;
    };
    const given = typeof status === 'number' ? status : statusCode;
    const code =
      typeof given === 'number' &&
      Number.isInteger(given) &&
      given >= 400 &&
      given <= 599
        ? given
        : 500;
    if (code >= 500) this.#report('A request failed:', error);
    const detail =
      expose === true && typeof message === 'string' ? message : undefined;
    const reply = new HttpError(code, detail).toReply();
    response.set(stringHeaders(headers));
    send(response, reply);
    // Read what is left of the body, so the connection can be reused.
    request.resume();
  }

  /**
   * Keep `res` until it is done. A response that begins while the engine
   * stops closes its connection; one already begun has its connection
   * closed once it finishes, so keep-alive clients can't hold `stop` open.
   */
  #track(res: ServerResponse): void {
    if (this.#closing !== undefined) res.setHeader('connection', 'close');
    this.#responses.add(res);
    const done = (): void => {
      this.#responses.delete(res);
      const closing = this.#closing;
      // Once Node has released the connection, it is idle: close it.
      if (closing !== undefined) {
        setImmediate(() => {
          closing.closeIdleConnections();
        });
      }
    };
    res.once('finish', done);
    res.once('close', done);
  }

  /**
   * Stop accepting connections and close idle ones, then wait for requests
   * in flight. After `options.timeout` milliseconds, close the connections
   * still open, ending those requests.
   */
  stop(options: StopOptions = {}): Promise<void> {
    const server = this.#server;
    if (server === undefined) return Promise.resolve();
    this.#server = undefined;
    this.#closing = server;
    // Responses not begun yet ask the client to close the connection; the
    // others' connections close once they finish (see `#track`).
    for (const res of this.#responses) {
      if (!res.headersSent) res.setHeader('connection', 'close');
    }
    return new Promise((resolve, reject) => {
      const timer =
        options.timeout === undefined
          ? undefined
          : setTimeout(() => {
              server.closeAllConnections();
            }, options.timeout);
      server.close((error) => {
        clearTimeout(timer);
        this.#closing = undefined;
        if (error === undefined) resolve();
        else reject(error);
      });
      server.closeIdleConnections();
    });
  }
}

/**
 * One Express request and response, as the application reads and answers
 * them.
 */
class ExpressExchange implements EngineExchange<Request, Response> {
  constructor(
    readonly request: Request,
    readonly response: Response,
  ) {}

  headersSent(): boolean {
    return this.response.headersSent;
  }

  hasHeader(name: string): boolean {
    return this.response.hasHeader(name);
  }

  statusCode(): number {
    return this.response.statusCode;
  }

  /** Resolves on the response's `finish` (all sent) or `close` (connection gone). */
  finished(): Promise<void> {
    const response = this.response;
    if (response.writableFinished || response.destroyed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = (): void => {
        response.off('finish', done);
        response.off('close', done);
        resolve();
      };
      response.on('finish', done);
      response.on('close', done);
    });
  }

  respond(reply: Reply): void {
    send(this.response, reply);
  }

  /** `req.body`, as the app's body parsers left it (JSON by default). */
  readBody(): unknown {
    return this.request.body as unknown;
  }

  /**
   * The bytes a body parser kept with `keepRawBody` (the default app's JSON
   * parser does), or the body itself when it is a `Buffer` (as from
   * `express.raw()`); an empty `Buffer` for a request with no body.
   */
  readRawBody(): Buffer | undefined {
    const request = this.request;
    const kept = rawBodies.get(request);
    if (kept !== undefined) return kept;
    const body: unknown = request.body;
    if (Buffer.isBuffer(body)) return body;
    const length = request.headers['content-length'];
    const hasBody =
      request.headers['transfer-encoding'] !== undefined ||
      (length !== undefined && length !== '0');
    return hasBody ? undefined : Buffer.alloc(0);
  }

  /**
   * Aborts on the response's `close` when it wasn't complete: the client
   * closed the connection, or `stop` did, before the whole response went
   * out. Never aborts for a complete response.
   */
  signal(): AbortSignal {
    const response = this.response;
    if (response.writableFinished) return new AbortController().signal;
    // `destroyed`, not `closed`: Deno's Node compatibility has no `closed`.
    if (response.destroyed) return AbortSignal.abort(clientGone());
    const controller = new AbortController();
    response.once('close', () => {
      if (!response.writableFinished) controller.abort(clientGone());
    });
    return controller.signal;
  }

  /**
   * The request in web-standard types. A wildcard parameter, which Express
   * gives as an array of segments, is joined with `/`.
   */
  readRequest(): RequestView {
    const request = this.request;
    const params: Record<string, string> = {};
    // Express sets no params on a request no route matched.
    const raw = request.params as
      Record<string, string | string[] | undefined> | undefined;
    for (const [name, value] of Object.entries(raw ?? {})) {
      if (value !== undefined) {
        params[name] = Array.isArray(value) ? value.join('/') : value;
      }
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) {
        headers.append(name, item);
      }
    }
    const url = request.originalUrl;
    const mark = url.indexOf('?');
    return {
      method: request.method,
      path: request.path,
      params,
      query: new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1)),
      headers,
    };
  }
}

/** Send `reply` on `response`, unless a response was sent already. */
function send(response: Response, reply: Reply): void {
  if (response.headersSent) return;
  if (reply.status !== undefined) response.status(reply.status);
  response.set(reply.headers);
  const { body } = reply;
  if (body === undefined) response.end();
  else if (typeof body === 'string') {
    if (response.get('Content-Type') === undefined) {
      response.type('text/plain');
    }
    response.send(body);
  } else {
    const bytes = asBuffer(body);
    if (bytes === undefined) response.json(body);
    else response.send(bytes);
  }
}

/** `call.signal`'s reason when the connection closed before the response was complete. */
function clientGone(): DOMException {
  return new DOMException(
    'The connection closed before the response was complete.',
    'AbortError',
  );
}

const noop: RequestHandler = (_request, _response, next) => {
  next();
};

function method(name: HttpMethod): Lowercase<HttpMethod> {
  return name.toLowerCase() as Lowercase<HttpMethod>;
}

/** The string-valued headers of an error's `headers`, such as `Allow` on a `405`. */
function stringHeaders(headers: unknown): Record<string, string> {
  if (typeof headers !== 'object' || headers === null) return {};
  return Object.fromEntries(
    Object.entries(headers).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * `body` as a `Buffer` when it is bytes (a `Buffer`, another typed array or
 * `DataView`, or an `ArrayBuffer`), sharing its memory; otherwise `undefined`.
 */
function asBuffer(body: unknown): Buffer | undefined {
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return undefined;
}

const rawBodies = new WeakMap<IncomingMessage, Buffer>();

/**
 * A body parser's `verify` option that keeps the body's bytes for
 * `call.rawBody`, such as to check a webhook's signature:
 * `express.json({ verify: keepRawBody })`. It works with `express.json`,
 * `express.urlencoded` and `express.text`. The default app's JSON parser
 * has it already; add it to the parsers of an app you pass. The bytes are
 * kept as long as the request is.
 */
export function keepRawBody(
  request: IncomingMessage,
  _response: ServerResponse,
  bytes: Buffer,
): void {
  rawBodies.set(request, bytes);
}

/**
 * The app an engine serves when given none: JSON bodies (their bytes kept
 * for `call.rawBody`), no `X-Powered-By`.
 */
function defaultApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  return app.use(express.json({ verify: keepRawBody }));
}
