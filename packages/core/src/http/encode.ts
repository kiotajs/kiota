import { FRAMING, asUtf8, assertHeader } from './headers.js';
import type { Reply, ResponseHeaders } from './reply.js';
import { isStream, type BodyStream } from './stream.js';

/**
 * A response as an engine sends it: everything is decided, so every engine
 * sends the same.
 */
export interface EncodedResponse {
  readonly status: number;
  /** By name, in lower case. An array is one header line for each value. */
  readonly headers: ResponseHeaders;
  /**
   * Text, sent as UTF-8, bytes, or a readable stream or `Blob`, sent as its
   * bytes. `undefined` for none, as always for a `HEAD` request.
   */
  readonly body: string | Uint8Array | BodyStream | undefined;
}

/** What encoding a reply takes from its request. */
export interface EncodeOptions {
  /** The status when the reply has none. */
  readonly status: number;
  /** Whether it answers a `HEAD` request: the headers go out, and no body. */
  readonly head: boolean;
  /** The type the server's response has already, which wins over the body's own. */
  readonly type: string | undefined;
}

/** The statuses whose responses HTTP gives no body: what a handler returned with one isn't sent. */
export const BODILESS: ReadonlySet<number> = new Set([204, 205, 304]);

/**
 * `reply` as it goes out. A string is sent as text, bytes (a typed array or
 * an `ArrayBuffer`), a readable stream or a `Blob` as they are, and any
 * other value as JSON. The `content-type` is the reply's, or the response's
 * already, or else the one its body has, with `charset=utf-8` for text and
 * JSON. Throws for what can't be sent: a value JSON can't hold, or a header
 * HTTP can't carry.
 */
export function encode(
  reply: Reply,
  { status: current, head, type: given }: EncodeOptions,
): EncodedResponse {
  const status = reply.status ?? current;
  const headers = lowerCased(reply.headers);
  const value = BODILESS.has(status) ? undefined : reply.body;
  const typed = first(headers['content-type']) ?? given;
  let body: EncodedResponse['body'];
  let type: string | undefined;
  let length: number | undefined;
  if (value === undefined) {
    // A HEAD route of its own may say how long the body would be.
    if (!head) dropFraming(headers);
    return { status, headers, body: undefined };
  } else if (isStream(value)) {
    body = value as BodyStream;
    const blob = value instanceof Blob ? value : undefined;
    type = typed ?? (blob?.type || BYTES);
    length = blob?.size;
  } else {
    dropFraming(headers);
    const bytes = asBytes(value);
    body = bytes ?? (typeof value === 'string' ? value : toJson(value));
    if (bytes !== undefined) type = typed ?? BYTES;
    else if (typed !== undefined) type = asUtf8(typed);
    else type = typeof value === 'string' ? TEXT : JSON_TEXT;
    if (head) length = byteLength(body);
  }
  headers['content-type'] = type;
  if (length !== undefined) headers['content-length'] = String(length);
  return { status, headers, body: head ? undefined : body };
}

const TEXT = 'text/plain; charset=utf-8';
const JSON_TEXT = 'application/json; charset=utf-8';
const BYTES = 'application/octet-stream';

type Headers = Record<string, string | readonly string[]>;

/** `headers` by lower-case name, each checked. */
function lowerCased(headers: ResponseHeaders): Headers {
  const lower: Headers = {};
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const one of value as readonly unknown[]) assertHeader(name, one);
    } else assertHeader(name, value);
    lower[name.toLowerCase()] = value;
  }
  return lower;
}

/** Leave out what the reply says of its body's length: the server says it. */
function dropFraming(headers: Headers): void {
  for (const name of FRAMING) {
    if (name in headers) Reflect.deleteProperty(headers, name);
  }
}

function first(
  value: string | readonly string[] | undefined,
): string | undefined {
  return typeof value === 'object' ? value[0] : value;
}

/** `value` as bytes when it is some, sharing its memory. */
export function asBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return value instanceof ArrayBuffer ? new Uint8Array(value) : undefined;
}

function toJson(value: unknown): string {
  const text = JSON.stringify(value) as string | undefined;
  if (text !== undefined) return text;
  throw new TypeError(
    `A ${typeof value} was returned as a response: JSON can't hold it.`,
  );
}

function byteLength(body: string | Uint8Array): number {
  return typeof body === 'string'
    ? new TextEncoder().encode(body).length
    : body.length;
}
