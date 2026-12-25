import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  BodySource,
  BodyStream,
  EncodedResponse,
  HttpExchange,
} from '@kiotajs/core/engine';
import {
  asStream,
  discardStream,
  requestBody,
  requestHeaders,
  responseFinished,
  responseSignal,
} from '@kiotajs/core/node';

/**
 * One Fastify request and reply. The response goes out through
 * `reply.send`, so through Fastify's `onSend` hooks.
 */
export class FastifyExchange implements HttpExchange<
  FastifyRequest,
  FastifyReply
> {
  readonly request: FastifyRequest;
  readonly response: FastifyReply;
  readonly method: string;
  readonly url: string;
  readonly #decoded: BodySource | undefined;
  /** Whether `response.send` was called: with `onSend` hooks, it sends later. */
  #sending = false;
  /** Whether what it sends is a stream, which may fail. */
  #streaming = false;

  /** `decoded` is the body that a `preParsing` hook made of the request's, if one did. */
  constructor(
    request: FastifyRequest,
    response: FastifyReply,
    decoded: BodySource | undefined,
  ) {
    this.request = request;
    this.response = response;
    this.method = request.raw.method ?? 'GET';
    this.url = request.raw.url ?? '/';
    this.#decoded = decoded;
    const original = response.send.bind(response);
    response.send = (...args) => {
      this.#sending = true;
      return original(...args);
    };
  }

  get headers(): Headers {
    return requestHeaders(this.request.raw);
  }

  /** `request.body` when a content type parser of the server's own made it. */
  get body(): BodySource | undefined {
    const parsed: unknown = this.request.body;
    if (parsed !== undefined) {
      return { parsed, bytes: undefined, decoded: false };
    }
    const body = requestBody(this.request.raw);
    return body === undefined ? undefined : (this.#decoded ?? body);
  }

  get signal(): AbortSignal {
    return responseSignal(this.response.raw);
  }

  get status(): number {
    return this.response.statusCode;
  }

  get headersSent(): boolean {
    const { response } = this;
    return this.#sending || response.sent || response.raw.headersSent;
  }

  header(name: string): string | readonly string[] | undefined {
    const value = this.response.getHeader(name);
    return typeof value === 'number' ? String(value) : value;
  }

  async send({ status, headers, body }: EncodedResponse): Promise<void> {
    const { response } = this;
    const begin = (): void => {
      response.code(status);
      for (const [name, value] of Object.entries(headers)) {
        // Fastify would add a cookie to those set before.
        response.removeHeader(name);
        response.header(name, value);
      }
    };
    if (
      body === undefined ||
      typeof body === 'string' ||
      body instanceof Uint8Array
    ) {
      begin();
      response.send(body);
    } else {
      await this.#sendStream(body, begin);
    }
  }

  finished(): Promise<void> {
    return responseFinished(this.response.raw);
  }

  cut(): boolean {
    const { raw } = this.response;
    // Ended, or whole and on its way through `onSend` hooks.
    if (raw.writableEnded || !(raw.headersSent || this.#streaming)) {
      return false;
    }
    raw.destroy();
    return true;
  }

  /**
   * Send `body`, and resolve once it is all written. Calls `begin`, which
   * sets the status and headers, once there is a first chunk or the end, so a
   * stream that fails before it (such as a file that doesn't exist) can still
   * be answered as an error, without them. A later failure rejects too.
   * Destroys the stream when the client goes away, and resolves.
   */
  async #sendStream(body: BodyStream, begin: () => void): Promise<void> {
    const { response } = this;
    const { raw } = response;
    const stream = asStream(body);
    if (raw.destroyed) {
      discardStream(stream);
      return;
    }
    let left = false as boolean;
    const closed = (): void => {
      left = true;
      stream.destroy();
    };
    raw.once('close', closed);
    try {
      const chunks = await started(stream);
      // Fastify logs a failure and cuts the connection, but doesn't tell.
      const failed = new Promise<never>((_resolve, reject) => {
        chunks.once('error', (error) => {
          // Asked when it fails: Fastify closes the response after it.
          if (!left) reject(error);
        });
      });
      begin();
      this.#streaming = true;
      response.send(chunks);
      await Promise.race([responseFinished(raw), failed]);
    } catch (error) {
      // Nobody is there to answer.
      if (!left) throw error;
    } finally {
      raw.off('close', closed);
      discardStream(stream);
    }
  }
}

/** `stream` again, once its first chunk or its end has come. Rejects if it fails before. */
async function started(stream: Readable): Promise<Readable> {
  const chunks = stream[Symbol.asyncIterator]();
  let next = await chunks.next();
  async function* all(): AsyncGenerator {
    for (; next.done !== true; next = await chunks.next()) yield next.value;
  }
  // Not in object mode, so a chunk that is no text or bytes fails the
  // stream, where writing it to the response would end the process.
  return Readable.from(all(), { objectMode: false });
}
