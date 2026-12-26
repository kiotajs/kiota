import { lookup } from 'node:dns/promises';
import type {
  IncomingMessage,
  ServerOptions as HttpServerOptions,
} from 'node:http';
import type { ServerOptions as HttpsServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Readable } from 'node:stream';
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
  Token,
  type HttpEngine,
  type ListenOptions,
  type StopOptions,
} from '@kiotajs/core';
import type {
  HttpApp,
  HttpMatch,
  HttpMethod,
  ListenAddress,
} from '@kiotajs/core/engine';
import { ServerConnections } from '@kiotajs/core/node';
import { DecodedBody } from './body.js';
import { FastifyExchange } from './exchange.js';

/** The key of the current request, in each request's scope. */
export const FastifyRequestKey: Token<FastifyRequest> =
  new Token<FastifyRequest>('fastify.Request');
/** The key of the current reply, in each request's scope. */
export const FastifyReplyKey: Token<FastifyReply> = new Token<FastifyReply>(
  'fastify.Reply',
);

/** Fastify's options that the engine sets itself, or leaves to the application, and the old places of the router's. */
type EngineOption =
  | 'allowUnsafeRegex'
  | 'bodyLimit'
  | 'caseSensitive'
  | 'frameworkErrors'
  | 'ignoreDuplicateSlashes'
  | 'ignoreTrailingSlash'
  | 'maxParamLength'
  | 'querystringParser'
  | 'useSemicolonDelimiter';

/**
 * Options for `new FastifyEngine(options)`: Fastify's own server options,
 * such as `trustProxy`, `keepAliveTimeout` or `logger`, without the few the
 * engine sets itself. `routerOptions` are for the routes you add to
 * `fastify`: the application matches its own.
 */
export interface FastifyEngineOptions extends Omit<
  FastifyServerOptions,
  EngineOption
> {
  /** Options for `node:http`'s server. */
  readonly http?: HttpServerOptions | null;
  /** Serve HTTPS, with these options for `node:https`'s server, such as `key` and `cert`. */
  readonly https?: HttpsServerOptions | null;
}

type Constraint = NonNullable<
  FastifyRouterOptions<RawServerDefault>['constraints']
>[string];
type Handler = NonNullable<
  ReturnType<ReturnType<Constraint['storage']>['get']>
>;

/** The methods the application's routes can have. */
const METHODS: readonly HttpMethod[] = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];

/**
 * Serves an `Application` with Fastify 5.
 *
 * `fastify` is the Fastify instance: register plugins and hooks on it
 * before the application starts, or in an `onStart` hook. They apply to the
 * application's routes and its `404`s too. A route you add to it answers
 * before the application's.
 *
 * The application reads the body itself, when a handler or a schema first
 * asks for it. A content type parser you add to `fastify` runs before the
 * application, as Fastify runs it, and what it gives is what the
 * application reads.
 *
 * An error the application has no answer for goes to the error handler you
 * set on `fastify`. Without one it is sent as Problem Details, a `500`
 * unless the error says otherwise, and logged to the application's `log`.
 */
export class FastifyEngine implements HttpEngine {
  readonly requestKey: Token<FastifyRequest> = FastifyRequestKey;
  readonly responseKey: Token<FastifyReply> = FastifyReplyKey;
  /** The Fastify instance, for anything the application doesn't cover. */
  readonly fastify: FastifyInstance;
  /** The application, once started. */
  #app: HttpApp | undefined;
  /** Whether Fastify began to load plugins, so has some to close. */
  #loading = false;
  #closed = false;
  readonly #connections: ServerConnections;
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
        constraints: {
          ...options.routerOptions?.constraints,
          [KIOTA_ROUTE]: this.#routeConstraint(),
        },
      },
      // What Fastify refuses before any route or hook, such as a malformed path.
      frameworkErrors: (error, request, reply) => {
        this.#refusedAtOnce(error, request, reply);
      },
    });
    const { server } = this.fastify;
    this.#defaultErrorHandler = this.fastify.errorHandler;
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

  /**
   * Has Fastify's router ask the application which requests its routes
   * answer. One route of Fastify's stands for them all, so that a request
   * they don't answer is still matched with the plugins' routes and `404`s.
   */
  #routeConstraint(): Constraint {
    return {
      name: KIOTA_ROUTE,
      storage: () => {
        const handlers = new Map<unknown, Handler>();
        return {
          get: (value) => handlers.get(value) ?? null,
          set: (value, handler) => {
            handlers.set(value, handler);
          },
        };
      },
      deriveConstraint: (request: IncomingMessage) =>
        this.#app === undefined || findMatch(this.#app, request) === undefined
          ? ''
          : OURS,
    };
  }

  async start(app: HttpApp, options: ListenOptions): Promise<ListenAddress> {
    if (this.#app !== undefined) {
      throw new Error('The Fastify engine already started.');
    }
    this.#app = app;
    // As a promise, so that an error fails `start`: Fastify doesn't catch a
    // plugin's own.
    void this.fastify.register(
      (scope) =>
        new Promise<void>((resolve) => {
          this.#addTo(scope, app);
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
  async #listen({ host, port = 0 }: ListenOptions): Promise<void> {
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
  #addTo(scope: FastifyInstance, app: HttpApp): void {
    this.#keepBodies(scope);
    if (this.fastify.errorHandler === this.#defaultErrorHandler) {
      this.fastify.setErrorHandler((error, request, reply) => {
        this.#fail(app, error, request, reply);
      });
    }
    scope.setErrorHandler((error, request, reply) => {
      // The application's turn, unless the error is one it left.
      if (stateOf(request).handled) throw error;
      this.#run(app, request, reply, (exchange) =>
        app.handleUnmatched(exchange, error),
      );
    });
    scope.route({
      method: [...METHODS],
      url: '/*',
      constraints: { [KIOTA_ROUTE]: OURS },
      exposeHeadRoute: false,
      // After the hooks that plugins add to each route, such as
      // `@fastify/compress`'s decoder.
      preParsing: (request, reply, stream, done) => {
        keepStream(request, reply, stream);
        done();
      },
      handler: (request, reply) => {
        const match = findMatch(app, request.raw);
        // A copy: a hook may change its own.
        request.params = { ...match?.params };
        this.#run(app, request, reply, (exchange) =>
          app.handle(exchange, match),
        );
      },
    });
    try {
      // `reply.callNotFound()` comes here too, of a route or a hook.
      scope.setNotFoundHandler((request, reply) => {
        this.#run(app, request, reply, (exchange) =>
          app.handleUnmatched(exchange),
        );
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
      keepStream(request, reply, stream);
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

  /**
   * What Fastify refuses before it has a route or an error handler for the
   * request, such as a malformed path, which the application tells itself.
   */
  #refusedAtOnce(
    error: FastifyError,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const app = this.#app;
    if (app === undefined) throw error;
    const reason = error.code === 'FST_ERR_BAD_URL' ? undefined : error;
    this.#run(
      app,
      request,
      reply,
      (exchange) => app.handleUnmatched(exchange, reason),
      (left) => {
        this.#fail(app, left, request, reply);
      },
    );
  }

  /**
   * Hand a request to the application, and an error it leaves to `leave`:
   * by default to Fastify's error handling, `onError` hooks included.
   */
  #run(
    app: HttpApp,
    request: FastifyRequest,
    reply: FastifyReply,
    handle: (exchange: FastifyExchange) => Promise<void>,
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
    const exchange = new FastifyExchange(request, reply, state.decoded);
    handle(exchange).catch((error: unknown) => {
      // Fastify had it too, as of a stream that failed as it was sent.
      if (state.failed !== undefined && state.failed.error === error) return;
      if (exchange.headersSent) void app.fail(exchange, error);
      else leave(error);
    });
  }

  /** Have the application answer an error nothing else did. */
  #fail(
    app: HttpApp,
    error: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const state = stateOf(request);
    state.failed = { error };
    // A new one: what the application sent first may have failed in a hook.
    void app.fail(new FastifyExchange(request, reply, state.decoded), error);
  }
}

/** The name of the constraint that Fastify's router asks the application by. */
const KIOTA_ROUTE = 'kiotaRoute';
/** Its value for a request that a route of the application's answers. */
const OURS = 'yes';

const MATCH = Symbol('kiota.match');

/** What `app` matched a request with, and as what: a hook may change either. */
interface Matched {
  readonly method: string;
  readonly url: string;
  readonly match: HttpMatch | undefined;
}

/**
 * The application's route for `request`, looked for once: Fastify's router
 * asks which requests are the application's, and then its handler for the
 * route.
 */
function findMatch(
  app: HttpApp,
  request: IncomingMessage & { [MATCH]?: Matched },
): HttpMatch | undefined {
  const { method = 'GET', url = '/' } = request;
  const last = request[MATCH];
  if (last?.method === method && last.url === url) return last.match;
  const match = app.match(method, url);
  request[MATCH] = { method, url, match };
  return match;
}

/** What the engine knows of a request. */
interface RequestState {
  /** Its body, when a `preParsing` hook replaced it. */
  decoded: DecodedBody | undefined;
  /** Whether the application handles or handled it: it had its turn with the errors. */
  handled: boolean;
  /** The error it was answered for as failed, which may come from the application as well. */
  failed: { readonly error: unknown } | undefined;
}

const STATE = Symbol('kiota.requestState');

/**
 * `request`'s state, kept on the request itself: a weak map that every
 * request goes into makes each garbage collection slower.
 */
function stateOf(request: FastifyRequest): RequestState {
  const holder = request as { [STATE]?: RequestState | undefined };
  return (holder[STATE] ??= {
    decoded: undefined,
    handled: false,
    failed: undefined,
  });
}

/** Remember `stream`, the body as `preParsing` hooks made it, when it isn't the request itself. */
function keepStream(
  request: FastifyRequest,
  reply: FastifyReply,
  stream: Readable,
): void {
  const state = stateOf(request);
  if (stream === request.raw || state.decoded?.stream === stream) return;
  state.decoded = new DecodedBody(request.raw, reply.raw, stream);
}

/** Throw for an option that would break what the engine promises, as an untyped caller may pass. */
function checkOptions(options: FastifyEngineOptions): void {
  const given = options as Record<string, unknown>;
  const refuse = (name: string, why: string): never => {
    throw new TypeError(`FastifyEngine doesn't take \`${name}\`: ${why}`);
  };
  if (given.bodyLimit !== undefined) {
    refuse(
      'bodyLimit',
      "the application's own `bodyLimit` option, or a route's, limits what it reads.",
    );
  }
  if (given.http2 !== undefined && given.http2 !== false) {
    refuse('http2', 'it serves HTTP/1.1, over TLS with `https`.');
  }
  if (given.frameworkErrors !== undefined) {
    refuse('frameworkErrors', 'the application answers those errors.');
  }
}
