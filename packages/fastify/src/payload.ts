import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { HttpError } from '@kiotajs/core';
import { responseSignal } from '@kiotajs/core/engine';
import { refusal } from './errors.js';

/**
 * A request's body, which nobody read yet: the request itself, or what a
 * `preParsing` hook made of it, such as a decoder the request is piped to.
 */
export class Payload {
  readonly #request: IncomingMessage;
  readonly #response: ServerResponse;
  #stream: Readable;
  /** What a decoder failed with, maybe before anybody read it. */
  #failure: { readonly cause: unknown } | undefined;
  #bytes: Promise<Buffer | undefined> | undefined;
  #reading = false;

  constructor(request: IncomingMessage, response: ServerResponse) {
    this.#request = request;
    this.#response = response;
    this.#stream = request;
  }

  /** Take the body from `stream`, what a `preParsing` hook made of it. */
  from(stream: Readable): void {
    if (stream === this.#request) return;
    this.#stream = stream;
    // A decoder fails as the bytes come, and with no listener that would
    // end the process.
    stream.on('error', (cause: unknown) => {
      this.#failure ??= { cause };
    });
    this.#response.once('finish', () => {
      this.#discard();
    });
  }

  /** Whether a `preParsing` hook replaced the request's own bytes. */
  get replaced(): boolean {
    return this.#stream !== this.#request;
  }

  /**
   * The bytes, read once; `undefined` when something else read them. More
   * than `limit` are an `HttpError` `413`, and ones that can't be read, such
   * as when the client went away, a `400`.
   */
  read(limit: number): Promise<Buffer | undefined> {
    return (this.#bytes ??= this.#read(limit));
  }

  async #read(limit: number): Promise<Buffer | undefined> {
    const stream = this.#stream;
    const signal = responseSignal(this.#response);
    if (this.#failure !== undefined) throw unreadable(this.#failure.cause);
    if (signal.aborted) throw unreadable(signal.reason);
    if (stream.readableDidRead || stream.readableEnded) return undefined;
    if (stream.destroyed) throw unreadable(stream.errored);
    this.#reading = true;
    try {
      return await readBytes(stream, limit, signal);
    } finally {
      this.#reading = false;
      if (this.#response.writableFinished) this.#discard();
    }
  }

  /**
   * Read what is left of the request, so that the connection can carry the
   * next one: a decoder nobody reads holds it back. The decoder gets no more
   * of it, since a small body may be a large one decoded.
   */
  #discard(): void {
    if (this.#reading) return;
    this.#request.unpipe();
    this.#request.resume();
    this.#stream.resume();
  }
}

function unreadable(cause: unknown): HttpError {
  return (
    refusal(cause) ??
    new HttpError(400, 'The request body could not be read.', { cause })
  );
}

/** Read `stream` to its end, unless `signal` aborts. More than `limit` bytes are refused, with the rest left unread. */
function readBytes(
  stream: Readable,
  limit: number,
  signal: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const settle = (finish: () => void): void => {
      stream.off('data', read);
      stream.off('end', ended);
      stream.off('error', failed);
      stream.off('close', failed);
      signal.removeEventListener('abort', left);
      finish();
    };
    const read = (chunk: Buffer | string): void => {
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += bytes.length;
      chunks.push(bytes);
      if (size <= limit) return;
      settle(() => {
        stream.pause();
        reject(
          new HttpError(
            413,
            `The request body is larger than ${String(limit)} bytes.`,
          ),
        );
      });
    };
    const ended = (): void => {
      settle(() => {
        resolve(Buffer.concat(chunks, size));
      });
    };
    const failed = (cause?: unknown): void => {
      settle(() => {
        reject(unreadable(cause));
      });
    };
    // A decoder isn't told: it would wait for the rest.
    const left = (): void => {
      failed(signal.reason);
    };
    stream.on('data', read);
    stream.on('end', ended);
    stream.on('error', failed);
    stream.on('close', failed);
    signal.addEventListener('abort', left);
    // A `preParsing` hook may have paused it, as `@fastify/compress` does.
    stream.resume();
  });
}
