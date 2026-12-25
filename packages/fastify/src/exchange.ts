import type { Readable } from 'node:stream';
import type { FastifyBodyParser, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError, type Reply, type RequestView } from '@kiotajs/core';
import {
  asStream,
  discardStream,
  hasBody,
  isJsonType,
  requestHeaders,
  requestQuery,
  responseFinished,
  responseSignal,
  type EngineExchange,
} from '@kiotajs/core/engine';
import { refusal } from './errors.js';
import { pathOf } from './router.js';
import { send } from './send.js';

/** What an engine reads JSON bodies with. */
export interface BodyOptions {
  /** The most bytes to read. */
  readonly limit: number;
  /** Fastify's JSON parser, set up as the instance's is. */
  readonly parse: FastifyBodyParser<string>;
}

/**
 * One Fastify request and reply, as the application reads and answers them.
 */
export class FastifyExchange implements EngineExchange<
  FastifyRequest,
  FastifyReply
> {
  /** Whether `response.send` was called: with `onSend` hooks, it sends later. */
  #sending = false;
  #bytes: Promise<Buffer | undefined> | undefined;

  constructor(
    readonly request: FastifyRequest,
    readonly response: FastifyReply,
    private readonly params: Readonly<Record<string, string>>,
    /** The body to read: the request, or what a `preParsing` hook made of it. */
    private readonly payload: Readable,
    private readonly bodies: BodyOptions,
  ) {
    const original = response.send.bind(response);
    response.send = (...args) => {
      this.#sending = true;
      return original(...args);
    };
  }

  headersSent(): boolean {
    const { response } = this;
    return this.#sending || response.sent || response.raw.headersSent;
  }

  getHeader(name: string): string | readonly string[] | undefined {
    const value = this.response.getHeader(name);
    return typeof value === 'number' ? String(value) : value;
  }

  statusCode(): number {
    return this.response.statusCode;
  }

  finished(): Promise<void> {
    return responseFinished(this.response.raw);
  }

  signal(): AbortSignal {
    return responseSignal(this.response.raw);
  }

  /**
   * Send `reply`, unless a response was sent or is on its way, such as when
   * a handler returns what `response.send(...)` does: `response` itself.
   */
  async respond(reply: Reply): Promise<void> {
    if (this.headersSent()) {
      const stream = asStream(reply.body);
      if (stream !== undefined) discardStream(stream);
      return;
    }
    await send(this.response, reply);
  }

  readRequest(): RequestView {
    const { raw } = this.request;
    return {
      method: this.request.method,
      path: pathOf(raw),
      params: this.params,
      query: requestQuery(raw.url ?? '/'),
      headers: requestHeaders(raw),
    };
  }

  /**
   * `request.body` when a content type parser of the app's own parsed it;
   * otherwise the body parsed now, if it is JSON. A body that can't be
   * parsed throws an `HttpError`, and one of another type a `415`.
   */
  async readBody(): Promise<unknown> {
    const { request } = this;
    if (request.body !== undefined) return request.body;
    if (!hasBody(request.raw)) return undefined;
    if (!isJsonType(request.headers['content-type'])) {
      throw new HttpError(
        415,
        'The request body must be JSON, with a JSON content type.',
      );
    }
    const encoding = this.#encoding();
    if (encoding !== undefined) {
      throw new HttpError(
        415,
        `The request body must not be encoded, as ${encoding}.`,
      );
    }
    const bytes = await this.#read();
    if (bytes === undefined || bytes.length === 0) return undefined;
    const body = await this.#parse(bytes.toString());
    // As on every engine: a schema for a bare number is a surprise elsewhere.
    if (typeof body !== 'object' || body === null) {
      throw new HttpError(400, 'The JSON body must be an object or an array.');
    }
    return body;
  }

  /**
   * The body's bytes as they arrived, whatever its type: read or not, and
   * parsed or not. A `Buffer` that a content type parser left as
   * `request.body` is returned as it is. `undefined` when a content type
   * parser or a `preParsing` hook read them.
   */
  async readRawBody(): Promise<Buffer | undefined> {
    const { request } = this;
    if (Buffer.isBuffer(request.body)) return request.body;
    if (!hasBody(request.raw)) return Buffer.alloc(0);
    if (request.body !== undefined || this.payload !== request.raw) {
      return undefined;
    }
    return this.#read();
  }

  /** The `content-encoding` nobody decoded: a `preParsing` hook, such as `@fastify/compress`'s, does. */
  #encoding(): string | undefined {
    const encoding = this.request.headers['content-encoding'];
    if (this.payload !== this.request.raw) return undefined;
    return encoding?.toLowerCase() === 'identity' ? undefined : encoding;
  }

  /** The payload's bytes, read once; `undefined` when something else read it. */
  #read(): Promise<Buffer | undefined> {
    return (this.#bytes ??= this.payload.readableDidRead
      ? Promise.resolve(undefined)
      : readBytes(this.payload, this.bodies.limit));
  }

  #parse(text: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const done = (error: Error | null, body?: unknown): void => {
        if (error === null) resolve(body);
        else reject(refusal(error) ?? error);
      };
      void this.bodies.parse(this.request, text, done);
    });
  }
}

/** Read `stream` to its end. More than `limit` bytes are an `HttpError` `413`, with the rest left unread. */
function readBytes(stream: Readable, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const settle = (finish: () => void): void => {
      stream.off('data', read);
      stream.off('end', ended);
      stream.off('error', failed);
      stream.off('close', failed);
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
        const client =
          refusal(cause) ??
          new HttpError(400, 'The request body could not be read.', { cause });
        reject(client);
      });
    };
    stream.on('data', read);
    stream.on('end', ended);
    stream.on('error', failed);
    stream.on('close', failed);
    // A `preParsing` hook may have paused it, as `@fastify/compress` does.
    stream.resume();
  });
}
