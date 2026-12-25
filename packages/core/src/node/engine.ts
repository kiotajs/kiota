import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { Token } from '../di/index.js';
import type {
  HttpEngine,
  ListenAddress,
  ListenOptions,
  HttpApp,
  StopOptions,
} from '../engine/contract.js';
import { NodeExchange } from './exchange.js';
import { NodeServer, type CreateServer } from './server.js';

/** The current request, in each request's scope. */
export const NodeRequestKey: Token<IncomingMessage> =
  new Token<IncomingMessage>('node.Request');
/** The current response, in each request's scope. */
export const NodeResponseKey: Token<ServerResponse> = new Token<ServerResponse>(
  'node.Response',
);

/** Options for `new NodeEngine(options)`. */
export interface NodeEngineOptions {
  /**
   * Makes the server the app listens with, called once as the engine
   * starts: pass `listener` to `createServer` of `node:https` for TLS, or
   * set the server's timeouts and `upgrade` handler. Return it without
   * listening. Defaults to `createServer` of `node:http`.
   */
  readonly createServer?: CreateServer;
}

/**
 * Serves an `Application` with the HTTP server of Node.js, and nothing
 * else: no framework, and no dependency. `call.request` and `call.response`
 * are its `IncomingMessage` and `ServerResponse`.
 *
 * @example
 * const app = new Application(new NodeEngine());
 */
export class NodeEngine implements HttpEngine<IncomingMessage, ServerResponse> {
  readonly requestKey: Token<IncomingMessage> = NodeRequestKey;
  readonly responseKey: Token<ServerResponse> = NodeResponseKey;
  readonly #server: NodeServer;

  constructor(options: NodeEngineOptions = {}) {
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

  start(
    app: HttpApp<IncomingMessage, ServerResponse>,
    options: ListenOptions,
  ): Promise<ListenAddress> {
    return this.#server.listen((request, response) => {
      const exchange = new NodeExchange(request, response);
      app.handle(exchange).catch((error: unknown) => app.fail(exchange, error));
    }, options);
  }

  stop(options: StopOptions = {}): Promise<void> {
    return this.#server.stop(options.timeout);
  }
}
