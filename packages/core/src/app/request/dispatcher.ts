import type { HttpExchange, HttpApp } from '../../engine/contract.js';
import { encode } from '../../http/encode.js';
import { isWellFormed, type RoutePath } from '../../http/path.js';
import {
  HttpError,
  toClientHttpError,
  toHttpError,
} from '../../http/problem.js';
import { reply, type Reply } from '../../http/reply.js';
import {
  readTarget,
  type HttpMethod,
  type RequestTarget,
} from '../../http/request.js';
import { Router } from '../../http/router.js';
import {
  prepareRoute,
  type AnyCall,
  type PreparedRoute,
  type RouteSetup,
} from './chain.js';
import { runRequest, type RequestContext } from './run.js';
import { RequestSource } from './source.js';

/** A route, as the app gives it to the dispatcher. */
export interface DispatchedRoute<Req, Res> extends RouteSetup<Req, Res> {
  readonly method: HttpMethod;
  readonly path: RoutePath;
}

/** The app as its engine sees it: gives each request to the route that answers it. */
export class Dispatcher<Req, Res> implements HttpApp<Req, Res> {
  readonly #context: RequestContext<Req, Res>;
  readonly #router = new Router<PreparedRoute<Req, Res>>();
  /** What runs around the answer to a request that has no route. */
  readonly #around: Omit<RouteSetup<Req, Res>, 'handler'>;
  readonly #unmatched: PreparedRoute<Req, Res>;

  constructor(
    context: RequestContext<Req, Res>,
    routes: readonly DispatchedRoute<Req, Res>[],
    around: Omit<RouteSetup<Req, Res>, 'handler'>,
  ) {
    this.#context = context;
    this.#around = around;
    this.#unmatched = prepareRoute({
      ...around,
      handler: (call: AnyCall<Req, Res>) =>
        this.#answerUnmatched(call.method, call.path),
    });
    for (const route of routes) {
      this.#router.add(route.method, route.path, prepareRoute(route));
    }
  }

  match(
    method: string,
    url: string,
  ): Readonly<Record<string, string>> | undefined {
    const { path } = readTarget(url);
    if (!isWellFormed(path)) return undefined;
    return this.#router.find(method, path)?.params;
  }

  handle(exchange: HttpExchange<Req, Res>): Promise<void> {
    const target = readTarget(exchange.url);
    const found = isWellFormed(target.path)
      ? this.#router.find(exchange.method, target.path)
      : undefined;
    return found === undefined
      ? this.#run(this.#unmatched, exchange, target, {})
      : this.#run(found.route, exchange, target, found.params);
  }

  handleUnmatched(
    exchange: HttpExchange<Req, Res>,
    error?: unknown,
  ): Promise<void> {
    const route = error === undefined ? this.#unmatched : this.#throwing(error);
    return this.#run(route, exchange, readTarget(exchange.url), {});
  }

  #run(
    route: PreparedRoute<Req, Res>,
    exchange: HttpExchange<Req, Res>,
    target: RequestTarget,
    params: Readonly<Record<string, string>>,
  ): Promise<void> {
    const source = new RequestSource(exchange, target, params, route.bodyLimit);
    return runRequest(this.#context, route, exchange, source);
  }

  async fail(exchange: HttpExchange<Req, Res>, error: unknown): Promise<void> {
    const { log } = this.#context;
    if (exchange.headersSent) {
      log.error(
        exchange.cut()
          ? 'A request failed after its response began:'
          : 'An error came after the response was sent:',
        error,
      );
      return;
    }
    const answer = toHttpError(error);
    if (answer.status >= 500) log.error('A request failed:', error);
    const { status, method } = exchange;
    try {
      await exchange.send(
        encode(answer.toReply(), {
          status,
          head: method === 'HEAD',
          type: undefined,
        }),
      );
    } catch (failure) {
      log.error('Answering a failed request failed:', failure);
      exchange.cut();
    }
  }

  /** The answer for a request no route matches. */
  #answerUnmatched(method: string, path: string): Reply {
    if (!isWellFormed(path)) {
      throw new HttpError(400, 'The path has a malformed escape.');
    }
    const allowed = this.#router.methodsFor(path);
    // A route that has the method was passed over by the server.
    const passed = allowed.some((other) => other === method);
    if (allowed.length === 0 || passed) throw new HttpError(404);
    const headers = { allow: allowed.join(', ') };
    if (method === 'OPTIONS') return reply(204, undefined, headers);
    throw new HttpError(405, undefined, { headers });
  }

  /** What answers a request the server has an `error` with already. */
  #throwing(error: unknown): PreparedRoute<Req, Res> {
    return prepareRoute({
      ...this.#around,
      handler: () => {
        // The client's mistake is an `HttpError`, so that a handler for
        // `Error` doesn't answer it with a 500.
        throw toClientHttpError(error) ?? error;
      },
    });
  }
}
