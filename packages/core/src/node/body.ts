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
    return chunksOf(this.#request);
  }
}

/**
 * The bytes of `request` as they come. Unlike its own iterator, which costs
 * more than all else that reading a small body takes, this does no more than
 * that: it leaves the request open when reading stops early, so that a `413`
 * can go out.
 */
async function* chunksOf(request: IncomingMessage): AsyncGenerator<Buffer> {
  // Somebody may have read a body that turned out empty.
  let ended = request.readableEnded;
  let failure: Error | undefined;
  /** Goes on, when it waits for more. */
  let wake: (() => void) | undefined;
  const onReadable = (): void => {
    wake?.();
  };
  const onEnd = (): void => {
    ended = true;
    wake?.();
  };
  const onError = (error: Error): void => {
    failure ??= error;
    wake?.();
  };
  const onClose = (): void => {
    if (!ended) onError(new Error('The connection closed.'));
  };
  request.on('readable', onReadable);
  request.on('end', onEnd);
  request.on('error', onError);
  request.on('close', onClose);
  // The client left before anybody listened.
  if (request.destroyed) onClose();
  try {
    for (;;) {
      const chunk = request.destroyed
        ? null
        : (request.read() as Buffer | null);
      if (chunk !== null) yield chunk;
      else if (failure !== undefined) throw failure;
      else if (ended) return;
      else {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }
  } finally {
    request.off('readable', onReadable);
    request.off('end', onEnd);
    request.off('error', onError);
    request.off('close', onClose);
  }
}
