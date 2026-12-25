import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as TlsServer } from 'node:tls';
import type { ListenAddress, ListenOptions } from '../engine/contract.js';
import { ServerConnections } from './connections.js';

/** Makes the server that gives its requests to `listener`, without listening. */
export type CreateServer = (listener: RequestListener) => Server;

/**
 * The `node:http` (or `node:https`) server of an engine: it starts and stops
 * as `HttpEngine` asks.
 */
export class NodeServer {
  readonly #create: CreateServer;
  #running:
    | { readonly server: Server; readonly connections: ServerConnections }
    | undefined;

  constructor(create: CreateServer = (listener) => createServer(listener)) {
    this.#create = create;
  }

  /** The server, while it listens. */
  get server(): Server | undefined {
    return this.#running?.server;
  }

  /** Listen, and give each request to `listener`. Rejects if it can't. */
  listen(
    listener: RequestListener,
    { port = 0, host }: ListenOptions,
  ): Promise<ListenAddress> {
    if (this.#running !== undefined) {
      return Promise.reject(new Error('The engine already started.'));
    }
    return new Promise((resolve, reject) => {
      const server = this.#create((request, response) => {
        connections.track(request, response);
        listener(request, response);
      });
      const connections = new ServerConnections(server);
      server.once('error', reject);
      server.listen({ port, host }, () => {
        server.off('error', reject);
        this.#running = { server, connections };
        const address = server.address() as AddressInfo;
        resolve({
          host: address.address,
          port: address.port,
          ...(server instanceof TlsServer ? { secure: true } : {}),
        });
      });
    });
  }

  /**
   * Stop accepting connections and close idle ones, then wait for requests
   * in flight. After `timeout` milliseconds, close the connections still
   * open, ending those requests.
   */
  async stop(timeout?: number): Promise<void> {
    const running = this.#running;
    this.#running = undefined;
    await running?.connections.stop(timeout);
  }
}
