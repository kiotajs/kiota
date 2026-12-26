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
    return new RequestChunks(this.#request);
  }
}

/** What settles the `next` that waits for more. */
interface Waiting {
  readonly resolve: (result: IteratorResult<Uint8Array, undefined>) => void;
  readonly reject: (reason: Error) => void;
}

/**
 * The bytes of a request as they come, read from the first `next` on. Its
 * own iterator, or a generator over its events, costs more than all else
 * that reading a small body takes. This leaves the request open when reading
 * stops early, so that a `413` can go out.
 */
class RequestChunks implements AsyncIterableIterator<Uint8Array, undefined> {
  readonly #request: IncomingMessage;
  /** What came while nobody waited for it. */
  #queue: Uint8Array[] = [];
  /** The bytes `#queue` got since it was last empty. */
  #queued = 0;
  #started = false;
  #ended = false;
  #failure: Error | undefined;
  #waiting: Waiting | undefined;

  constructor(request: IncomingMessage) {
    this.#request = request;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  next(): Promise<IteratorResult<Uint8Array, undefined>> {
    if (!this.#started) this.#start();
    const value = this.#queue.shift();
    if (value !== undefined) {
      if (this.#queue.length === 0) {
        this.#queued = 0;
        if (this.#request.isPaused()) this.#request.resume();
      }
      return Promise.resolve({ done: false, value });
    }
    return new Promise((resolve, reject) => {
      this.#waiting = { resolve, reject };
      if (this.#ended || this.#failure !== undefined) this.#finish();
    });
  }

  return(): Promise<IteratorResult<Uint8Array, undefined>> {
    this.#stop();
    // With nobody listening, the rest would be read and lost.
    this.#request.pause();
    return Promise.resolve({ done: true, value: undefined });
  }

  #start(): void {
    this.#started = true;
    const request = this.#request;
    // Somebody may have read a body that turned out empty.
    this.#ended = request.readableEnded;
    request.on('data', this.#onData);
    request.on('end', this.#onEnd);
    request.on('error', this.#onError);
    request.on('close', this.#onClose);
    // Listening starts it, unless somebody paused it before.
    if (request.isPaused()) request.resume();
    // The client left before anybody listened.
    if (request.destroyed) this.#onClose();
  }

  #stop(): void {
    const request = this.#request;
    request.off('data', this.#onData);
    request.off('end', this.#onEnd);
    request.off('error', this.#onError);
    request.off('close', this.#onClose);
  }

  /** Tell the one waiting, if any, that no more comes. */
  #finish(): void {
    const waiting = this.#waiting;
    if (waiting === undefined) return;
    this.#waiting = undefined;
    this.#stop();
    if (this.#failure !== undefined) waiting.reject(this.#failure);
    else waiting.resolve({ done: true, value: undefined });
  }

  readonly #onData = (value: Uint8Array): void => {
    const waiting = this.#waiting;
    if (waiting !== undefined) {
      this.#waiting = undefined;
      waiting.resolve({ done: false, value });
      return;
    }
    this.#queue.push(value);
    this.#queued += value.length;
    if (this.#queued >= this.#request.readableHighWaterMark) {
      this.#request.pause();
    }
  };

  readonly #onEnd = (): void => {
    this.#ended = true;
    this.#finish();
  };

  readonly #onError = (error: Error): void => {
    this.#failure ??= error;
    this.#finish();
  };

  readonly #onClose = (): void => {
    if (!this.#ended) this.#onError(new Error('The connection closed.'));
  };
}
