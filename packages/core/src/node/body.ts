import type { IncomingMessage } from 'node:http';
import type { BodySource } from '../http/body.js';

/** The unread body of `request`, if it comes with one, as its headers say. */
export function requestBody(request: IncomingMessage): BodySource | undefined {
  const { headers } = request;
  const length = headers['content-length'] ?? '0';
  return length === '0' && headers['transfer-encoding'] === undefined
    ? undefined
    : new NodeBody(request);
}

/** The body of a `node:http` request that nothing parsed. */
class NodeBody implements BodySource {
  readonly #request: IncomingMessage;
  readonly parsed = undefined;
  readonly decoded = false;

  constructor(request: IncomingMessage) {
    this.#request = request;
  }

  get bytes(): AsyncIterable<Uint8Array> | undefined {
    if (this.#request.readableDidRead) return undefined;
    // Destroying the request closes its connection, before a 413 goes out.
    return this.#request.iterator({ destroyOnReturn: false });
  }
}
