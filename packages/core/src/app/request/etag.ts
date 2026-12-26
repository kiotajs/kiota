import { createHash } from 'node:crypto';
import { asBytes } from '../../http/encode.js';
import { Reply, isReply, respondsItself } from '../../http/reply.js';
import { isStream } from '../../http/stream.js';
import { givenHeader, type Call } from './call.js';
import type { Handler, InterceptorFunction } from './handlers.js';

/**
 * An interceptor that lets clients ask again for what they have: it sends
 * an `ETag` made of the body with each `200` answer to a `GET` or `HEAD`,
 * and a `304` without a body when the request's `If-None-Match` has that
 * tag. The handler still runs: what it saves is sending the body.
 *
 * Add it to the routes that are read again and again:
 * `catalog.intercept(etag())`. A response that has an `etag` already, from
 * the reply's headers or `call.setHeader`, keeps it, such as one made of a
 * version column. A stream or a `Blob` gets none
 * otherwise, since it isn't read here.
 */
export function etag(): InterceptorFunction {
  return async (call: Call, next: Handler) => {
    const value = await next.handle(call);
    if (call.method !== 'GET' && call.method !== 'HEAD') return value;
    if (value === undefined || value === respondsItself) return value;
    const { status, body, headers } = isReply(value)
      ? value
      : new Reply(undefined, value);
    if (status !== undefined && status !== 200) return value;
    const own =
      Object.entries(headers).find(
        ([name]) => name.toLowerCase() === 'etag',
      )?.[1] ?? givenHeader(call, 'etag');
    const tag = typeof own === 'string' ? own : tagOf(body);
    if (tag === undefined) return value;
    if (!matches(call.headers.get('if-none-match'), tag)) {
      return own === undefined
        ? new Reply(status, body, { ...headers, etag: tag })
        : value;
    }
    const kept = Object.entries(headers).filter(
      ([name]) => !OF_BODY.has(name.toLowerCase()),
    );
    return new Reply(304, undefined, {
      ...Object.fromEntries(kept),
      ...(own === undefined ? { etag: tag } : {}),
    });
  };
}

/** The headers that describe a body, which a `304` has none of. */
const OF_BODY: ReadonlySet<string> = new Set([
  'content-encoding',
  'content-language',
  'content-length',
  'content-range',
  'content-type',
]);

/**
 * A tag for `body` as it is sent, or `undefined` for one that isn't read
 * here. It is weak, since a proxy may compress the body on its way.
 */
function tagOf(body: unknown): string | undefined {
  if (body === undefined || isStream(body)) return undefined;
  const sent =
    typeof body === 'string'
      ? body
      : (asBytes(body) ?? (JSON.stringify(body) as string | undefined));
  if (sent === undefined) return undefined;
  return `W/"${createHash('sha1').update(sent).digest('base64url')}"`;
}

/** Whether `header`, an `If-None-Match`, has `tag`: compared weakly, as HTTP says to. */
function matches(header: string | null, tag: string): boolean {
  if (header === null) return false;
  if (header.trim() === '*') return true;
  const wanted = opaque(tag);
  // A tag may hold a comma, so split by what a tag looks like.
  return (header.match(/(?:W\/)?"[^"]*"/g) ?? []).some(
    (one) => opaque(one) === wanted,
  );
}

function opaque(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2) : tag;
}
