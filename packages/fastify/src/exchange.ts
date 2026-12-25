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
import type { Payload } from './payload.js';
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

  constructor(
    readonly request: FastifyRequest,
    readonly response: FastifyReply,
    private readonly params: Readonly<Record<string, string>>,
    private readonly payload: Payload,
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
    const contentType = request.raw.headers['content-type'];
    if (!isJsonType(contentType)) {
      throw new HttpError(
        415,
        'The request body must be JSON, with a JSON content type.',
      );
    }
    const charset = charsetOf(contentType);
    if (!JSON_CHARSETS.has(charset)) {
      throw new HttpError(
        415,
        `The request body must be in UTF-8, not ${charset}.`,
      );
    }
    const encoding = this.#encoding();
    if (encoding !== undefined) {
      throw new HttpError(
        415,
        `The request body must not be encoded, as ${encoding}.`,
      );
    }
    const bytes = await this.payload.read(this.bodies.limit);
    if (bytes === undefined || bytes.length === 0) return undefined;
    const body = await this.#parse(new TextDecoder(charset).decode(bytes));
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
    if (request.body !== undefined || this.payload.replaced) return undefined;
    return this.payload.read(this.bodies.limit);
  }

  /** The `content-encoding` nobody decoded: a `preParsing` hook, such as `@fastify/compress`'s, does. */
  #encoding(): string | undefined {
    const encoding = this.request.headers['content-encoding'];
    if (this.payload.replaced) return undefined;
    return encoding?.toLowerCase() === 'identity' ? undefined : encoding;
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

/** The charset a content type names, in lower case, or JSON's own, `utf-8`. */
function charsetOf(contentType: string | undefined): string {
  const [, charset = 'utf-8'] =
    /;\s*charset\s*=\s*"?([^\s;"]+)/i.exec(contentType ?? '') ?? [];
  return charset.toLowerCase();
}

/** The charsets JSON is read in: Unicode's, as `TextDecoder` has them. */
const JSON_CHARSETS = new Set([
  'utf-8',
  'utf8',
  'utf-16',
  'utf-16le',
  'utf-16be',
]);
