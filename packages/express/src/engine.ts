import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as TlsServer } from 'node:tls';
import type { Readable } from 'node:stream';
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
import {
  asBuffer,
  asStream,
  discardStream,
  hasBody,
  isJsonType,
  requestHeaders,
  requestQuery,
  responseFinished,
  responseSignal,
  ServerConnections,
  toClientHttpError,
  toHttpError,
  type EngineExchange,
  type EngineFallback,
  type EngineRoute,
  type EngineStartOptions,
  type ListenAddress,
} from '@kiotajs/core/engine';
import { sendStream } from './stream.js';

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
  readonly createServer?: (listener: RequestListener) => Server;
  /**
   * The largest request body the engine reads, for `call.readBody`, `body`
   * schemas and `call.readRawBody`: a number of bytes, or a string such as
   * `'1mb'`. A larger one is answered with a `413`. Defaults to `'100kb'`.
   * A body parser you add to `express` has its own limit.
   */
  readonly bodyLimit?: number | string;
}

/**
 * Serves an `Application` with Express 5.
 *
 * A handler's return value is sent as text (strings, as `text/plain` unless
 * the handler set a type), as is (bytes: buffers, typed arrays and
 * `ArrayBuffer`s; readable streams and `Blob`s) or as JSON (anything else),
 * with whatever status the handler set (or `reply` gives). A handler that
 * returns `respondsItself` responds itself.
 *
 * A JSON body is parsed when the application first asks for it, so after
 * the interceptors and not at all for a request they refuse; a malformed
 * one is an `HttpError` like any other. `request.body` holds only what
 * Express middleware of your own put there, which is then what the
 * application reads.
 *
 * The application answers `HttpError`s and unmatched requests itself, and
 * the client errors (`4xx`) of Express and its middleware. Other errors go to Express's error handling, so add an
 * error-handling middleware to `express` to change how they look. Without one,
 * they are sent as Problem Details too: with their own error status or
 * `500`, and their message as `detail` only when they are marked `expose`. Server
 * errors, and errors after a response was complete (such as a request
 * scope failing to dispose), go to the application's `log`.
 */
export class ExpressEngine implements HttpEngine<Request, Response> {
  readonly requestKey: Token<Request> = ExpressRequest;
  readonly responseKey: Token<Response> = ExpressResponse;
  /** The Express app, for anything the application doesn't cover. */
  readonly express: Express;
  #log: Logger | undefined;
  #server: Server | undefined;
  #connections: ServerConnections | undefined;
  #fallback: EngineFallback<Request, Response> | undefined;
  /** Requests whose error the application left to the engine: it had its turn. */
  readonly #leftToExpress = new WeakSet<Request>();
  /** The application's routes, added to `express` as the engine starts. */
  readonly #routes: (() => void)[] = [];
  readonly #createServer: (listener: RequestListener) => Server;
  readonly #parsers: Parsers;

  constructor(options: ExpressEngineOptions = {}) {
    this.express = options.express ?? defaultApp();
    this.#createServer =
      options.createServer ?? ((listener) => createServer(listener));
    this.#parsers = parsers(options.bodyLimit);
  }

  /**
   * The HTTP server, from when it listens (so in `onReady` hooks) until the
   * engine stops: for its timeouts, or an `upgrade` listener such as a
   * WebSocket server's. `stop` waits for upgraded connections too, until
   * its timeout, so close them in an `onStopping` hook.
   */
  get server(): Server | undefined {
    return this.#server;
  }

  /** Report `error` to the application's log (set on `start`, before any request). */
  #report(message: string, error: unknown): void {
    (this.#log ?? console).error(message, error);
  }

  /**
   * Keep the route, and add it to `express` as the engine starts: middleware
   * added to `express` before then, such as in an `onStart` hook, runs before
   * every route. Express reads kiota's path syntax the same way.
   */
  route(route: EngineRoute<Request, Response>): void {
    const verb = method(route.method);
    const handler = this.#middleware((exchange) => route.handle(exchange));
    this.#routes.push(() => {
      this.express[verb](route.path.encoded, handler);
    });
  }

  /**
   * Runs `handle` once Express is done with a request without answering
   * it, so after every route and middleware (even ones added to `express`
   * later) and after Express's automatic `OPTIONS` responses. A client
   * error from Express or its middleware, such as for a malformed path,
   * goes to it too.
   */
  fallback(handle: EngineFallback<Request, Response>): void {
    this.#fallback = handle;
  }

  #middleware(
    handle: (exchange: EngineExchange<Request, Response>) => Promise<void>,
  ): RequestHandler {
    return (req, res, next) => {
      handle(new ExpressExchange(req, res, this.#parsers)).catch(
        (error: unknown) => {
          // A complete response is the client's already; Express would cut
          // the connection. A partial one should be cut, so Express gets it.
          if (res.writableEnded) {
            this.#report('An error came after the response was sent:', error);
          } else {
            this.#leftToExpress.add(req);
            next(error);
          }
        },
      );
    };
  }

  start(options: EngineStartOptions): Promise<ListenAddress> {
    if (this.#server !== undefined) {
      return Promise.reject(new Error('The Express engine already started.'));
    }
    for (const setting of ['case sensitive routing', 'strict routing']) {
      if (this.express.enabled(setting)) {
        return Promise.reject(
          new Error(
            `The Express app has "${setting}" on, but kiota's routes ignore case and a trailing slash on every engine. Turn it off, or put the routes that need it on an express.Router of their own.`,
          ),
        );
      }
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
        this.#connections = connections;
        const { address, port } = server.address() as AddressInfo;
        const secure = server instanceof TlsServer;
        resolve({ host: address, port, ...(secure ? { secure } : {}) });
      };
      const server = this.#createServer((req, res) => {
        connections.track(req, res);
        this.#serve(req, res);
      });
      const connections = new ServerConnections(server);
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
    const request = req as Request;
    const response = res as Response;
    const done = (error?: unknown): void => {
      this.#answerError(request, response, error);
    };
    this.express(request, response, (error?: unknown) => {
      const fallback = this.#fallback;
      const refused =
        error === undefined ? undefined : toClientHttpError(error);
      if (
        fallback === undefined ||
        response.headersSent ||
        this.#leftToExpress.has(request) ||
        (error !== undefined && refused === undefined)
      ) {
        done(error);
        return;
      }
      this.#middleware((exchange) => fallback(exchange, refused))(
        request,
        response,
        done,
      );
    });
  }

  /**
   * Answer an error that reached the end of Express's handling, as
   * Problem Details: with the error status it has, or `500`. A server error
   * is logged. An error after the response began can't be answered: it is
   * logged and the connection cut, so the client sees the response is
   * incomplete.
   */
  #answerError(request: Request, response: Response, error: unknown): void {
    if (error === undefined) {
      // Nothing answered and no fallback: only before the app started.
      if (!response.headersSent) {
        void send(response, new HttpError(404).toReply());
      }
      return;
    }
    if (response.headersSent) {
      this.#report('A request failed after its response began:', error);
      request.socket.destroy();
      return;
    }
    const answer = toHttpError(error);
    if (answer.status >= 500) this.#report('A request failed:', error);
    void send(response, answer.toReply());
  }

  /**
   * Stop accepting connections and close idle ones, then wait for requests
   * in flight. After `options.timeout` milliseconds, close the connections
   * still open, ending those requests.
   */
  stop(options: StopOptions = {}): Promise<void> {
    const connections = this.#connections;
    if (connections === undefined) return Promise.resolve();
    this.#server = undefined;
    this.#connections = undefined;
    return connections.stop(options.timeout);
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
    private readonly parsers: Parsers,
  ) {}

  headersSent(): boolean {
    return this.response.headersSent;
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const value = this.response.getHeader(name);
    return typeof value === 'number' ? String(value) : value;
  }

  statusCode(): number {
    return this.response.statusCode;
  }

  finished(): Promise<void> {
    return responseFinished(this.response);
  }

  respond(reply: Reply): Promise<void> {
    return send(this.response, reply);
  }

  /**
   * `req.body` when middleware of the app's own parsed it; otherwise the
   * body parsed now, if it is JSON. A body that can't be parsed throws the
   * parser's error as an `HttpError`, and one of another type a `415`.
   */
  async readBody(): Promise<unknown> {
    await this.#parse();
    const body: unknown = this.request.body;
    if (body === undefined && hasBody(this.request) && !isJson(this.request)) {
      throw new HttpError(
        415,
        'The request body must be JSON, with a JSON content type.',
      );
    }
    return body;
  }

  /**
   * The body's bytes as they arrived, whatever its type: the ones kept as it was parsed
   * (even when that failed), a `Buffer` that `express.raw()` left as
   * `req.body`, or the ones still to be read. `undefined` when middleware
   * read them without `keepRawBody`.
   */
  async readRawBody(): Promise<Buffer | undefined> {
    const request = this.request;
    try {
      await this.#parse();
    } catch (error) {
      if (!rawBodies.has(request)) throw error;
    }
    const kept = rawBodies.get(request);
    if (kept !== undefined) return kept;
    const body: unknown = request.body;
    if (Buffer.isBuffer(body)) return body;
    if (!hasBody(request)) return Buffer.alloc(0);
    // Not JSON, and nobody read it yet.
    if (body !== undefined || request.readableDidRead) return undefined;
    await run(this.parsers.raw, request, this.response);
    // Only the bytes were asked for: `readBody` still finds nothing parsed.
    request.body = undefined;
    return rawBodies.get(request);
  }

  #json: Promise<void> | undefined;

  /** Parse a JSON body into `request.body`, unless something did. */
  async #parse(): Promise<void> {
    if (this.request.body !== undefined) return;
    await (this.#json ??= run(this.parsers.json, this.request, this.response));
  }

  signal(): AbortSignal {
    return responseSignal(this.response);
  }

  /**
   * The request in web-standard types. A wildcard parameter, which Express
   * gives as an array of segments, is joined with `/`, without the one
   * trailing slash that kiota's paths ignore.
   */
  readRequest(): RequestView {
    const request = this.request;
    const params: Record<string, string> = {};
    // Express sets no params on a request no route matched.
    const raw = request.params as
      Record<string, string | string[] | undefined> | undefined;
    for (const [name, value] of Object.entries(raw ?? {})) {
      if (value !== undefined) {
        params[name] = Array.isArray(value) ? joinWildcard(value) : value;
      }
    }
    return {
      method: request.method,
      path: request.path,
      params,
      query: requestQuery(request.originalUrl),
      headers: requestHeaders(request),
    };
  }
}

/**
 * Send `reply` on `response`, unless a response was sent already. Resolves
 * once a stream is sent; anything else is handed to Node.js at once. A reply
 * that can't be sent, such as one JSON can't hold, leaves none of its
 * status and headers for the error's answer.
 */
async function send(response: Response, reply: Reply): Promise<void> {
  const stream = asStream(reply.body);
  if (response.headersSent) {
    if (stream !== undefined) discardStream(stream);
    return;
  }
  const begun = (): boolean => response.headersSent;
  const status = response.statusCode;
  const headers = response.getHeaders();
  try {
    await write(response, reply, stream);
  } catch (error) {
    if (!begun()) {
      for (const name of response.getHeaderNames()) response.removeHeader(name);
      for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) response.setHeader(name, value);
      }
      response.statusCode = status;
    }
    throw error;
  }
}

/** Write `reply`, its body as `stream` when it is one. */
async function write(
  response: Response,
  reply: Reply,
  stream: Readable | undefined,
): Promise<void> {
  const { body } = reply;
  const begin = (): void => {
    if (reply.status !== undefined) response.status(reply.status);
    for (const [name, value] of Object.entries(reply.headers)) {
      response.set(name, typeof value === 'string' ? value : [...value]);
    }
  };
  if (stream !== undefined) {
    const beginStream = (): void => {
      begin();
      if (body instanceof Blob) {
        response.set('Content-Length', String(body.size));
      }
      if (response.get('Content-Type') === undefined) {
        const type = body instanceof Blob ? body.type : '';
        response.type(type === '' ? 'application/octet-stream' : type);
      }
    };
    if (response.req.method === 'HEAD') {
      discardStream(stream);
      beginStream();
      response.end();
    } else await sendStream(response, stream, beginStream);
    return;
  }
  begin();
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

/** A wildcard's segments as one string. A last empty one is the path's trailing slash. */
function joinWildcard(segments: readonly string[]): string {
  const slash = segments.length > 1 && segments.at(-1) === '';
  return (slash ? segments.slice(0, -1) : segments).join('/');
}

function method(name: HttpMethod): Lowercase<HttpMethod> {
  return name.toLowerCase() as Lowercase<HttpMethod>;
}

const rawBodies = new WeakMap<IncomingMessage, Buffer>();

/**
 * A body parser's `verify` option that keeps the body's bytes for
 * `call.readRawBody`, such as to check a webhook's signature:
 * `express.urlencoded({ verify: keepRawBody })`. For the parsers you add
 * to an app of your own (`express.json`, `express.urlencoded`,
 * `express.text`); the engine needs no help with a body nothing parsed.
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

/** What an engine reads bodies with. */
interface Parsers {
  readonly json: RequestHandler;
  readonly raw: RequestHandler;
}

function parsers(limit: number | string = '100kb'): Parsers {
  const options = { limit, verify: keepRawBody };
  return {
    json: express.json({ ...options, type: isJson }),
    raw: express.raw({ ...options, type: () => true }),
  };
}

function isJson(request: IncomingMessage): boolean {
  return isJsonType(request.headers['content-type']);
}

/** Run a body parser on `request` now. Its client errors reject as `HttpError`s. */
function run(
  parser: RequestHandler,
  request: Request,
  response: Response,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // A parser gives `verify` the decompressed bytes: keep the ones that came.
    const arrived: Buffer[] = [];
    const keep = (chunk: Buffer): void => {
      arrived.push(chunk);
    };
    const encoding = request.headers['content-encoding'] ?? 'identity';
    const encoded = encoding.toLowerCase() !== 'identity' && hasBody(request);
    const read = encoded && !request.readableDidRead;
    void parser(request, response, (error?: unknown) => {
      request.off('data', keep);
      if (read && rawBodies.has(request)) {
        rawBodies.set(request, Buffer.concat(arrived));
      }
      if (error === undefined) {
        resolve();
        return;
      }
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- as the parser gave it
      reject(toClientHttpError(error) ?? error);
    });
    // Only beside a parser that reads: a listener starts the body flowing.
    if (read && request.readableFlowing === true) request.on('data', keep);
  });
}

/** The app an engine serves when given none: a plain one, without `X-Powered-By`. */
function defaultApp(): Express {
  return express().disable('x-powered-by');
}
