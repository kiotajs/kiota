import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  BodySource,
  BodyStream,
  EncodedResponse,
  HttpConnection,
  HttpExchange,
} from '@kiotajs/core/engine';
import {
  asStream,
  discardStream,
  requestBody,
  requestConnection,
  requestHeader,
  requestHeaders,
  responseFinished,
  responseSignal,
} from '@kiotajs/core/node';

/** The `send` a reply has without the engine. */
const SEND = Symbol('kiota.send');
/** Whether a reply's `send` was called: with `onSend` hooks, it sends later. */
const SENDING = Symbol('kiota.sending');

type WatchedReply = FastifyReply & {
  [SEND]?: FastifyReply['send'];
  [SENDING]?: boolean;
};

/**
 * Note from now on when `reply.send` is called. The same function does it for
 * every reply: with one of its own, a reply stays in memory long after its
 * response is sent.
 */
function watchSend(reply: FastifyReply): WatchedReply {
  const watched: WatchedReply = reply;
  // Once: a second exchange may follow for the same reply, for its error.
  if (watched[SEND] === undefined) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Called on the reply again.
    watched[SEND] = watched.send;
    watched.send = sendWatched;
  }
  watched[SENDING] = false;
  return watched;
}

const sendWatched: FastifyReply['send'] = function (
  this: WatchedReply,
  ...args
) {
  this[SENDING] = true;
  return this[SEND]?.(...args) ?? this;
};

/**
 * One Fastify request and reply. The response goes out through
 * `reply.send`, so through Fastify's `onSend` hooks.
 */
export class FastifyExchange implements HttpExchange {
  readonly request: FastifyRequest;
  readonly response: WatchedReply;
  readonly method: string;
  readonly url: string;
  readonly #decoded: BodySource | undefined;
  /** Whether what it sends is a stream, which may fail. */
  #streaming = false;

  /** `decoded` is the body that a `preParsing` hook made of the request's, if one did. */
  constructor(
    request: FastifyRequest,
    response: FastifyReply,
    decoded: BodySource | undefined,
  ) {
    this.request = request;
    this.response = watchSend(response);
    this.method = request.raw.method ?? 'GET';
    this.url = request.raw.url ?? '/';
    this.#decoded = decoded;
  }

  get connection(): HttpConnection {
    return requestConnection(this.request.raw);
  }

  get headers(): Headers {
    return requestHeaders(this.request.raw);
  }

  requestHeader(name: string): string | undefined {
    return requestHeader(this.request.raw, name);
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
    return (
      response[SENDING] === true || response.sent || response.raw.headersSent
    );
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
        if (name === 'set-cookie') response.removeHeader(name);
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
  // Refused here, while the application can still answer it.
  if (next.done !== true && !isBytes(next.value)) {
    throw new TypeError(
      'A stream returned as a response must give text or bytes, not objects.',
    );
  }
  async function* all(): AsyncGenerator {
    for (; next.done !== true; next = await chunks.next()) yield next.value;
  }
  // Not in object mode, so a chunk that is no text or bytes fails the
  // stream, where writing it to the response would end the process.
  return Readable.from(all(), { objectMode: false });
}

function isBytes(chunk: unknown): boolean {
  return typeof chunk === 'string' || chunk instanceof Uint8Array;
}
