import { lookup } from 'node:dns/promises';
import type { ServerOptions as HttpServerOptions } from 'node:http';
import type { ServerOptions as HttpsServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import { Server as TlsServer } from 'node:tls';
import {
  fastify,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyRouterOptions,
  type FastifyServerOptions,
  type RawServerDefault,
} from 'fastify';
import {
  HttpError,
  Token,
  type HttpEngine,
  type Logger,
  type Module,
  type Routes,
  type StopOptions,
} from '@kiotajs/core';
import {
  ServerConnections,
  toHttpError,
  type EngineExchange,
  type EngineFallback,
  type EngineStartOptions,
  type ListenAddress,
} from '@kiotajs/core/engine';
import { refusal } from './errors.js';
import { FastifyExchange, type BodyOptions } from './exchange.js';
import { Payload } from './payload.js';
import {
  pathOf,
  Router,
  type FastifyRouteOptions,
  type Match,
  type Route,
} from './router.js';
import { send } from './send.js';

/** The key of the current request, in each request's scope. */
export const FastifyRequestKey: Token<FastifyRequest> =
  new Token<FastifyRequest>('fastify.Request');
/** The key of the current reply, in each request's scope. */
export const FastifyReplyKey: Token<FastifyReply> = new Token<FastifyReply>(
  'fastify.Reply',
);

/**
 * `Module<FastifyEngine>`: a module that uses Fastify's request and reply
 * types, and the `FastifyEngine` itself as `app.engine`, such as to
 * register a plugin on `app.engine.fastify`.
 */
export type FastifyModule = Module<FastifyEngine>;

/**
 * `Routes<Prefix, FastifyEngine>`: routes under `Prefix`, with Fastify's
 * request and reply types, such as the argument of a function that adds a
 * group's routes from a file of its own, `FastifyRoutes<'/admin'>`.
 */
export type FastifyRoutes<Prefix extends string = ''> = Routes<
  Prefix,
  FastifyEngine
>;

/** The router's options that kiota's paths decide: they ignore case and a trailing slash. */
type PathOption = 'caseSensitive' | 'ignoreTrailingSlash';

/** Fastify's options that the engine sets itself, and the old places of the router's. */
type EngineOption =
  | PathOption
  | 'allowUnsafeRegex'
  | 'frameworkErrors'
  | 'ignoreDuplicateSlashes'
  | 'maxParamLength'
  | 'querystringParser'
  | 'routerOptions'
  | 'useSemicolonDelimiter';

/**
 * Options for `new FastifyEngine(options)`: Fastify's own server options,
 * such as `trustProxy`, `bodyLimit` (1 MiB by default), `keepAliveTimeout`
 * or `logger`, without the few the engine sets itself.
 */
export interface FastifyEngineOptions extends Omit<
  FastifyServerOptions,
  EngineOption
> {
  /** Options for `node:http`'s server. */
  readonly http?: HttpServerOptions | null;
  /** Serve HTTPS, with these options for `node:https`'s server, such as `key` and `cert`. */
  readonly https?: HttpsServerOptions | null;
  /** Fastify's router options, except the ones kiota's paths decide. */
  readonly routerOptions?: Omit<
    FastifyRouterOptions<RawServerDefault>,
    PathOption
  >;
}

type Handle = (
  exchange: EngineExchange<FastifyRequest, FastifyReply>,
) => Promise<void>;

/**
 * Serves an `Application` with Fastify 5.
 *
 * `fastify` is the Fastify instance: register plugins and hooks on it
 * before the application starts, or in an `onStart` hook. They apply to the
 * application's routes and its `404`s too.
 *
 * A handler's return value is sent as text (strings, as `text/plain` unless
 * the handler set a type), as is (bytes: buffers, typed arrays and
 * `ArrayBuffer`s; readable streams and `Blob`s) or as JSON (anything else),
 * with whatever status the handler set (or `reply` gives). A handler that
 * returns `respondsItself` responds itself.
 *
 * A JSON body is parsed when the application first asks for it, so after
 * the interceptors and not at all for a request they refuse; a malformed
 * one is an `HttpError` like any other. A content type parser you add to
 * `fastify` runs before them, as Fastify runs it, and what it gives is what
 * the application reads.
 *
 * The application answers `HttpError`s and unmatched requests itself, and
 * the client errors (`4xx`) of Fastify and its plugins. Other errors go to
 * the error handler you set on `fastify`. Without one, they are sent as
 * Problem Details too: with their own error status or `500`, and their
 * message as `detail` only when they are marked `expose`. Server errors,
 * and errors after a response was complete (such as a request scope failing
 * to dispose), go to the application's `log`.
 */
export class FastifyEngine implements HttpEngine<FastifyRequest, FastifyReply> {
  readonly requestKey: Token<FastifyRequest> = FastifyRequestKey;
  readonly responseKey: Token<FastifyReply> = FastifyReplyKey;
  /** The Fastify instance, for anything the application doesn't cover. */
  readonly fastify: FastifyInstance;
  /** What a route's `engine` option may set: see `FastifyRouteOptions`. */
  readonly routeOptions: readonly (keyof FastifyRouteOptions)[] = ['config'];
  #log: Logger | undefined;
  #started = false;
  /** Whether Fastify began to load plugins, so has some to close. */
  #loading = false;
  #closed = false;
  #fallback: EngineFallback<FastifyRequest, FastifyReply> | undefined;
  readonly #routes: Route[] = [];
  readonly #connections: ServerConnections;
  readonly #bodies: BodyOptions;
  /** The error handler Fastify begins with, to tell whether you set another. */
  readonly #defaultErrorHandler: FastifyInstance['errorHandler'];

  constructor(options: FastifyEngineOptions = {}) {
    checkOptions(options);
    this.fastify = fastify({
      // Serve a request that comes on an open connection while stopping, as
      // the app does until then, and close the connection after it.
      return503OnClosing: false,
      ...options,
      routerOptions: {
        // Any length a URL has room for: the parameters are the app's to check.
        maxParamLength: 1_000_000,
        ...options.routerOptions,
        caseSensitive: false,
        ignoreTrailingSlash: true,
      },
      // What Fastify refuses before any route or hook, such as a malformed path.
      frameworkErrors: (error, request, reply) => {
        this.#refusedAtOnce(error, request, reply);
      },
    });
    const { server, initialConfig } = this.fastify;
    this.#defaultErrorHandler = this.fastify.errorHandler;
    this.#bodies = {
      limit: initialConfig.bodyLimit ?? 1_048_576,
      parse: this.fastify.getDefaultJsonParser(
        options.onProtoPoisoning ?? 'error',
        options.onConstructorPoisoning ?? 'error',
      ),
    };
    // The first plugin, so loaded before any of yours: they all wait for
    // the start, or for an `onStart` hook that awaits one.
    void this.fastify.register((_scope, _options, done) => {
      this.#loading = true;
      done();
    });
    const connections = new ServerConnections(server);
    this.#connections = connections;
    server.prependListener('request', (request, response) => {
      connections.track(request, response);
    });
  }

  /** Keep the route, and add it to `fastify` as the engine starts, after your plugins. */
  route(route: Route): void {
    this.#routes.push(route);
  }

  /**
   * Runs `handle` for a request no route answers, those you add to
   * `fastify` included, and for one that Fastify or a plugin refuses with a
   * client error before its route runs, such as for a malformed path.
   */
  fallback(handle: EngineFallback<FastifyRequest, FastifyReply>): void {
    this.#fallback = handle;
  }

  async start(options: EngineStartOptions): Promise<ListenAddress> {
    if (this.#started) {
      throw new Error('The Fastify engine already started.');
    }
    this.#started = true;
    this.#log = options.log;
    // As a promise, so that an error fails `start`: Fastify doesn't catch a
    // plugin's own.
    void this.fastify.register(
      (scope) =>
        new Promise<void>((resolve) => {
          this.#addTo(scope);
          resolve();
        }),
    );
    await this.#listen(options);
    const { server } = this.fastify;
    const { address, port } = server.address() as AddressInfo;
    const secure = server instanceof TlsServer;
    return { host: address, port, ...(secure ? { secure } : {}) };
  }

  /** Listen where `options` say: on every interface by default, where Fastify's default is `localhost`. */
  async #listen({ host, port = 0 }: EngineStartOptions): Promise<void> {
    if (host !== undefined) {
      // For the name, Fastify listens on each of its addresses, with a
      // server for each, and only waits for the first one's requests.
      const address =
        host === 'localhost' ? (await lookup(host)).address : host;
      await this.fastify.listen({ host: address, port });
      return;
    }
    try {
      await this.fastify.listen({ host: '::', port });
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      // No IPv6 here, as Node.js itself falls back.
      if (code !== 'EAFNOSUPPORT' && code !== 'EADDRNOTAVAIL') throw error;
      await this.fastify.listen({ host: '0.0.0.0', port });
    }
  }

  /**
   * Stop accepting connections and close idle ones, then wait for requests
   * in flight, and run Fastify's `onClose` hooks. After `options.timeout`
   * milliseconds, close the connections still open, ending those requests.
   * The hooks run after a start that failed too, if plugins were loaded.
   */
  async stop(options: StopOptions = {}): Promise<void> {
    if (!this.#loading || this.#closed) return;
    this.#closed = true;
    const { server } = this.fastify;
    await Promise.all([
      server.listening ? this.#connections.stop(options.timeout) : undefined,
      this.fastify.close(),
    ]);
  }

  /** Add the application's routes and `404` to `scope`, a Fastify plugin's, once your plugins are loaded. */
  #addTo(scope: FastifyInstance): void {
    this.#keepBodies(scope);
    if (this.fastify.errorHandler === this.#defaultErrorHandler) {
      this.fastify.setErrorHandler((error, request, reply) => {
        this.#answer(error, request, reply);
      });
    }
    scope.setErrorHandler((error, request, reply) => {
      this.#refused(error, request, reply);
    });
    const router = new Router(this.#routes);
    const routes = router.fastifyRoutes();
    if (router.isContested) {
      scope.addConstraintStrategy({
        name: CLAIM,
        storage: () => new Map(),
        deriveConstraint: (request) => router.claim(request),
      });
    }
    const answer = (
      request: FastifyRequest,
      reply: FastifyReply,
      matched: Match | undefined,
    ): void => {
      if (matched === undefined) this.#unmatched(request, reply);
      else {
        const { route, params } = matched;
        this.#run(request, reply, params, (exchange) => route.handle(exchange));
      }
    };
    for (const route of routes) {
      scope.route({
        method: route.method,
        url: route.url,
        exposeHeadRoute: false,
        ...(route.config === undefined ? {} : { config: route.config }),
        ...(route.claim === undefined
          ? {}
          : { constraints: { [CLAIM]: route.claim } }),
        // After the hooks that plugins add to each route, such as
        // `@fastify/compress`'s decoder.
        preParsing: (request, _reply, stream, done) => {
          stateOf(request).payload?.from(stream);
          done();
        },
        handler: (request, reply) => {
          answer(request, reply, router.match(route, pathOf(request.raw)));
        },
      });
    }
    try {
      scope.setNotFoundHandler((request, reply) => {
        const { method, raw } = request;
        // A route's own `reply.callNotFound()` comes here too.
        const passedOn = stateOf(request).handled;
        const matched = passedOn ? undefined : router.find(method, pathOf(raw));
        answer(request, reply, matched);
      });
    } catch (cause) {
      throw new Error(
        'The Fastify instance has a not-found handler, but the application answers unmatched requests itself. Give the handler to a Fastify plugin with a prefix, or shape the 404 with an interceptor or `app.exception(HttpError, ...)`.',
        { cause },
      );
    }
  }

  /**
   * Leave the bodies that Fastify would parse in `scope` before the
   * handler for the application to read, if it does. A type with a content
   * type parser of yours keeps it.
   */
  #keepBodies(scope: FastifyInstance): void {
    scope.addHook('preParsing', (request, reply, stream, done) => {
      const payload = new Payload(request.raw, reply.raw);
      payload.from(stream);
      stateOf(request).payload = payload;
      // Fastify would refuse a type it can't read, such as an empty one,
      // even without a body: the application only looks at one it reads.
      const type = request.raw.headers['content-type'];
      if (type !== undefined && !request.mediaType) {
        request.headers = { ...request.headers, 'content-type': undefined };
      }
      done();
    });
    for (const type of ['application/json', 'text/plain', '*']) {
      try {
        scope.addContentTypeParser(type, (_request, _stream, done) => {
          done(null, undefined);
        });
      } catch (error) {
        // Fastify lets its own parsers be replaced, and no others.
        const { code } = error as FastifyError;
        if (code !== 'FST_ERR_CTP_ALREADY_PRESENT') throw error;
      }
    }
  }

  /** Have the application answer a request no route matches. */
  #unmatched(request: FastifyRequest, reply: FastifyReply): void {
    const fallback = this.#fallback;
    if (fallback === undefined) throw new HttpError(404);
    this.#run(request, reply, {}, (exchange) => fallback(exchange));
  }

  /**
   * An error of a request on its way through Fastify. The client's, before
   * the application had the request, is the application's to answer, as a
   * request no route matched; the rest go to `fastify`'s error handler.
   */
  #refused(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
    const fallback = this.#fallback;
    const refused = stateOf(request).handled ? undefined : refusal(error);
    if (fallback === undefined || refused === undefined) throw error;
    this.#run(request, reply, {}, (exchange) => fallback(exchange, refused));
  }

  /** As `#refused`, before Fastify has a route or an error handler for the request. */
  #refusedAtOnce(
    error: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const fallback = this.#fallback;
    const refused = refusal(error);
    const answer = (left: unknown): void => {
      this.#answer(left, request, reply);
    };
    if (fallback === undefined || refused === undefined) answer(error);
    else {
      const handle: Handle = (exchange) => fallback(exchange, refused);
      this.#run(request, reply, {}, handle, answer);
    }
  }

  /**
   * Hand a request to the application, and an error it leaves to `leave`:
   * by default to Fastify's error handling, `onError` hooks included.
   */
  #run(
    request: FastifyRequest,
    reply: FastifyReply,
    params: Readonly<Record<string, string>>,
    handle: Handle,
    leave: (error: unknown) => void = (error) => {
      // Fastify sends any other value as the body.
      reply.send(
        error instanceof Error
          ? error
          : new Error('A value that is no Error was thrown.', { cause: error }),
      );
    },
  ): void {
    const state = stateOf(request);
    state.handled = true;
    const payload = state.payload ?? new Payload(request.raw, reply.raw);
    const exchange = new FastifyExchange(
      request,
      reply,
      params,
      payload,
      this.#bodies,
    );
    handle(exchange).catch((error: unknown) => {
      if (this.#tooLate(error, exchange)) return;
      leave(error);
    });
  }

  /**
   * Whether `error`, which the application left to the engine, comes too
   * late to be answered. One after the response began is logged and the
   * connection cut, so the client sees the response is incomplete.
   */
  #tooLate(error: unknown, exchange: FastifyExchange): boolean {
    const { request, response } = exchange;
    const { raw } = response;
    const { answered } = stateOf(request);
    if (answered !== undefined && answered.error === error) return true;
    if (raw.writableEnded) {
      this.#report('An error came after the response was sent:', error);
      return true;
    }
    if (!exchange.headersSent()) return false;
    this.#report('A request failed after its response began:', error);
    // Otherwise it is still on its way, through `onSend` hooks.
    if (raw.headersSent || response.sent) raw.destroy();
    return true;
  }

  /**
   * Answer an error nothing else did, as Problem Details: with the error
   * status it has, or `500`. A server error is logged.
   */
  #answer(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
    stateOf(request).answered = { error };
    const answer = toHttpError(error);
    if (answer.status >= 500) this.#report('A request failed:', error);
    send(reply, answer.toReply()).catch((failure: unknown) => {
      this.#report('Answering a failed request failed:', failure);
      reply.raw.destroy();
    });
  }

  /** Report `error` to the application's log (set on `start`, before any request). */
  #report(message: string, error: unknown): void {
    (this.#log ?? console).error(message, error);
  }
}

/** The constraint that gives a contested route its own requests: see `Router.claim`. */
const CLAIM = 'kiotaRoute';

/** What the engine knows of a request. */
interface RequestState {
  /** Its body, unread: see `#keepBodies`. */
  payload: Payload | undefined;
  /** Whether the application handles or handled it: its errors are the engine's to answer. */
  handled: boolean;
  /** The error it was answered for here, which may come from the application as well. */
  answered: { readonly error: unknown } | undefined;
}

const STATE = Symbol('kiota.requestState');

/**
 * `request`'s state, kept on the request itself: a weak map that every
 * request goes into makes each garbage collection slower.
 */
function stateOf(request: FastifyRequest): RequestState {
  const holder = request as { [STATE]?: RequestState | undefined };
  return (holder[STATE] ??= {
    payload: undefined,
    handled: false,
    answered: undefined,
  });
}

/** Throw for an option that would break what the engine promises, as an untyped caller may pass. */
function checkOptions(options: FastifyEngineOptions): void {
  const given = options as Record<string, unknown>;
  const router = (given.routerOptions ?? {}) as Record<string, unknown>;
  const refuse = (name: string, why: string): never => {
    throw new TypeError(`FastifyEngine doesn't take \`${name}\`: ${why}`);
  };
  for (const name of ['caseSensitive', 'ignoreTrailingSlash']) {
    if (name in given || name in router) {
      refuse(name, "kiota's routes ignore case and a trailing slash.");
    }
  }
  if (given.http2 !== undefined && given.http2 !== false) {
    refuse('http2', 'it serves HTTP/1.1, over TLS with `https`.');
  }
  if (given.frameworkErrors !== undefined) {
    refuse('frameworkErrors', 'the application answers those errors.');
  }
}
