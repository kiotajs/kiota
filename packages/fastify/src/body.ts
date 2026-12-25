import { on } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import type { BodySource } from '@kiotajs/core/engine';
import { responseSignal } from '@kiotajs/core/node';

/**
 * The unread body that a `preParsing` hook made of a request's, such as a
 * decoder the request is piped to.
 */
export class DecodedBody implements BodySource {
  readonly parsed = undefined;
  readonly decoded = true;
  readonly #request: IncomingMessage;
  readonly #response: ServerResponse;
  readonly stream: Readable;
  /** What the decoder failed with, maybe before anybody read it. */
  #failure: { readonly cause: unknown } | undefined;
  #reading = false;

  constructor(
    request: IncomingMessage,
    response: ServerResponse,
    stream: Readable,
  ) {
    this.#request = request;
    this.#response = response;
    this.stream = stream;
    // A decoder fails as the bytes come, and with no listener that would
    // end the process.
    stream.on('error', (cause: unknown) => {
      this.#failure ??= { cause };
    });
    response.once('finish', () => {
      this.#discard();
    });
    response.once('close', () => {
      // The client left: a decoder isn't told, and would wait for the rest.
      if (!response.writableFinished) stream.destroy();
    });
  }

  get bytes(): AsyncIterable<Uint8Array> | undefined {
    const { readableDidRead, readableEnded } = this.stream;
    return readableDidRead || readableEnded ? undefined : this.#chunks();
  }

  async *#chunks(): AsyncGenerator<Uint8Array> {
    const stream = this.stream;
    if (this.#failure !== undefined) throw this.#failure.cause;
    if (stream.destroyed) throw new Error('The body was closed.');
    this.#reading = true;
    let ended = false as boolean;
    stream.once('end', () => {
      ended = true;
    });
    try {
      // By its events, not its iterator, which would destroy it, and the
      // request with it, when the application stops before the end.
      const chunks = on(stream, 'data', {
        close: ['end', 'close'],
        signal: responseSignal(this.#response),
      }) as AsyncIterable<[string | Uint8Array]>;
      // The hook may have paused it, as `@fastify/compress` does.
      stream.resume();
      for await (const [chunk] of chunks) yield Buffer.from(chunk as string);
      if (!ended) throw new Error('The body ended early.');
    } finally {
      stream.pause();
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
    this.stream.resume();
  }
}
