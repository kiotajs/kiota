import { validateHeaderName, validateHeaderValue } from 'node:http';
import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import type { Reply } from '@kiotajs/core';
import {
  asBuffer,
  asStream,
  discardStream,
  responseFinished,
} from '@kiotajs/core/engine';

/**
 * Send `reply` with `response.send`, so through Fastify's `onSend` hooks,
 * unless a response was sent already. Resolves once a stream is sent;
 * anything else is handed to Fastify at once. A reply that can't be sent,
 * such as one JSON can't hold, rejects before it changes `response`.
 */
export async function send(
  response: FastifyReply,
  reply: Reply,
): Promise<void> {
  const stream = asStream(reply.body);
  if (response.sent || response.raw.headersSent) {
    if (stream !== undefined) discardStream(stream);
    return;
  }
  const given =
    contentType(reply.headers) ?? response.getHeader('content-type');
  const begin = (type: string | undefined, length?: number): void => {
    // Throws for a status out of range, before anything is set.
    if (reply.status !== undefined) response.code(reply.status);
    for (const [name, value] of Object.entries(reply.headers)) {
      // Fastify would add a cookie to those set before.
      response.removeHeader(name);
      response.header(name, typeof value === 'string' ? value : [...value]);
    }
    if (type !== undefined) response.header('content-type', type);
    if (length !== undefined) {
      response.header('content-length', String(length));
    }
  };
  try {
    checkHeaders(reply.headers);
  } catch (error) {
    if (stream !== undefined) discardStream(stream);
    throw error;
  }
  if (stream !== undefined) {
    const blob = reply.body instanceof Blob ? reply.body : undefined;
    const beginStream = (): void => {
      begin(
        given === undefined
          ? blob?.type || 'application/octet-stream'
          : undefined,
        blob?.size,
      );
    };
    if (response.request.method === 'HEAD') {
      discardStream(stream);
      beginStream();
      response.send();
    } else await sendStream(response, stream, beginStream);
    return;
  }
  const { body } = reply;
  const bytes = asBuffer(body);
  if (body === undefined || bytes !== undefined) {
    begin(undefined);
    response.send(bytes);
    return;
  }
  const isText = typeof body === 'string';
  // Encoded here rather than by Fastify, which answers a failure itself.
  const text = isText ? body : JSON.stringify(body);
  begin(withCharset(given ?? (isText ? 'text/plain' : 'application/json')));
  response.send(text);
}

/**
 * Send `stream`, and resolve once it is all written. Calls `begin`, which
 * sets the status and headers, once there is a first chunk or the end, so a
 * stream that fails before it (such as a file that doesn't exist) can still
 * be answered as an error, without them; a later failure rejects too, and
 * Fastify cuts the connection. Destroys the stream when the client goes
 * away, and resolves.
 */
async function sendStream(
  response: FastifyReply,
  stream: Readable,
  begin: () => void,
): Promise<void> {
  const { raw } = response;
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

/** Throw a `TypeError` for a header HTTP can't carry: Fastify would only find out as it sends. */
function checkHeaders(headers: Reply['headers']): void {
  for (const [name, value] of Object.entries(headers)) {
    validateHeaderName(name);
    for (const one of typeof value === 'string' ? [value] : value) {
      validateHeaderValue(name, one);
    }
  }
}

function contentType(headers: Reply['headers']): string | undefined {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'content-type') return String(value);
  }
  return undefined;
}

/** `type` for text, which is sent as UTF-8 whatever charset it names. */
function withCharset(type: number | string | string[]): string {
  const text = String(type);
  const charset = /;\s*charset\s*=\s*("[^"]*"|[^;]*)/gi;
  if (/;\s*charset\s*=\s*"?utf-8"?\s*(;|$)/i.test(text)) return text;
  return `${text.replace(charset, '')}; charset=utf-8`;
}
