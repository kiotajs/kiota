import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';

/**
 * The connections of a `node:http` server (or a `node:https` one), followed
 * so that the server can stop as `HttpEngine.stop` asks: without waiting for
 * a connection that is idle, was never used or is kept alive, and cutting
 * those still busy after a timeout. Make one before the server listens, and
 * give it each request with `track`.
 */
export class ServerConnections {
  readonly #server: Server;
  /** Responses in progress, so `stop` can end their connections when they finish. */
  readonly #responses = new Set<ServerResponse>();
  /** Every open connection, those upgraded to another protocol included. */
  readonly #open = new Set<Socket>();
  /**
   * Connections that sent no request yet, which Node.js doesn't count as
   * idle, each with the bytes it had read when it opened: a TLS handshake's.
   */
  readonly #unused = new Map<Socket, number>();
  /**
   * Responses that began behind others: a client may send requests on one
   * connection without waiting for the answers, which go out in order.
   */
  readonly #queued = new Set<ServerResponse>();
  /** While the server stops: new responses close their connection. */
  #stopping = false;

  constructor(server: Server) {
    this.#server = server;
    const opened = (socket: Socket): void => {
      this.#open.add(socket);
      this.#unused.set(socket, socket.bytesRead);
      socket.once('close', () => {
        this.#open.delete(socket);
        this.#unused.delete(socket);
        this.#closeQueued(socket);
      });
    };
    server.on('connection', opened);
    // The socket requests come on, in place of the one the handshake used.
    server.on('secureConnection', opened);
  }

  /**
   * Follow a request, before anything answers it. A response that begins
   * while the server stops closes its connection; one already begun has its
   * connection closed once it finishes, so keep-alive clients can't hold
   * `stop` open.
   */
  track(request: IncomingMessage, response: ServerResponse): void {
    this.#unused.delete(request.socket);
    // Read what nobody read of the body, so that the connection can carry
    // the next request. Node.js does it only for a body nobody touched,
    // Deno never. It takes nothing from a reader still at work.
    response.once('finish', () => {
      request.resume();
    });
    if (this.#stopping) response.setHeader('connection', 'close');
    this.#responses.add(response);
    if (response.socket === null) this.#queued.add(response);
    const done = (): void => {
      this.#responses.delete(response);
      this.#queued.delete(response);
      // Once Node has released the connection, it is idle: close it.
      if (this.#stopping) {
        setImmediate(() => {
          this.#closeIdle();
        });
      }
    };
    response.once('finish', done);
    response.once('close', done);
  }

  /**
   * Close the responses still waiting for their turn on `socket`, which
   * closed. Node.js gives a response its connection only once the earlier
   * ones are out, so one that never got it has no `close` of its own, and
   * whoever waits for it (a request's scope, a stream) would wait forever.
   */
  #closeQueued(socket: Socket): void {
    for (const response of this.#queued) {
      if (response.req.socket !== socket || response.socket !== null) continue;
      response.destroy();
      response.emit('close');
    }
  }

  /**
   * Stop the server accepting connections and close idle ones, then wait
   * for requests in flight. After `timeout` milliseconds, close the
   * connections still open, ending those requests.
   */
  stop(timeout?: number): Promise<void> {
    const server = this.#server;
    this.#stopping = true;
    // Responses not begun yet ask the client to close the connection; the
    // others' connections close once they finish (see `track`).
    for (const response of this.#responses) {
      if (!response.headersSent) response.setHeader('connection', 'close');
    }
    return new Promise((resolve, reject) => {
      const timer =
        timeout === undefined
          ? undefined
          : setTimeout(() => {
              server.closeAllConnections();
              // Node.js leaves out the upgraded ones.
              for (const socket of this.#open) socket.destroy();
            }, timeout);
      server.close((error) => {
        clearTimeout(timer);
        this.#stopping = false;
        if (error === undefined) resolve();
        else reject(error);
      });
      this.#closeIdle();
      // Such as one a browser opens ahead of need: it may never send any.
      for (const [socket, atOpening] of this.#unused) {
        if (socket.bytesRead === atOpening) socket.destroy();
      }
    });
  }

  /**
   * Close the connections with no request in flight. Deno never counts one
   * as idle again when a request follows a streamed response on it, which
   * would hold `stop` open; so there, with no request left, close them all.
   */
  #closeIdle(): void {
    this.#server.closeIdleConnections();
    if ('Deno' in globalThis && this.#responses.size === 0) {
      this.#server.closeAllConnections();
    }
  }
}
