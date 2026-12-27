import { ApplicationError } from '../errors.js';
import { charsetOf, isJsonType } from './headers.js';
import { HttpError, toClientHttpError } from './problem.js';

/** A request's body as its engine holds it, before anybody asks for it. */
export interface BodySource {
  /**
   * What the server's own middleware or plugins made of the body, such as a
   * form's fields, which is then what the application reads. `undefined`
   * when they left it alone.
   */
  readonly parsed: unknown;
  /**
   * The body's bytes, a chunk at a time, or `undefined` when something else
   * read them. The application reads them at most once, and stops early when
   * there are too many: the connection must stay usable then.
   */
  readonly bytes: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | undefined;
  /**
   * Whether the server decoded `bytes`, so that they are no longer the ones
   * the client sent, and their `content-encoding` is undone.
   */
  readonly decoded: boolean;
}

/** What reading a request's body takes. */
export interface BodyRequest {
  readonly headers: Headers;
  /**
   * One header of the request, by its name in lower case, without making
   * `headers`: `undefined` when it isn't there. Optional: reading a body asks
   * `headers` when it is missing, which costs a few microseconds more.
   */
  requestHeader?(name: string): string | undefined;
  /** The body, or `undefined` for a request without one. */
  readonly body: BodySource | undefined;
}

/** What `RequestBody` reads: a request that always gives single headers. */
type ReadableRequest = Pick<Required<BodyRequest>, 'requestHeader' | 'body'>;

/** The largest body the application reads, unless told otherwise: 1 MiB. */
export const BODY_LIMIT = 1_048_576;

/** Reads one request's body, once, however often it is asked for. */
export class RequestBody {
  readonly #request: ReadableRequest;
  readonly #limit: number;
  #value: Promise<unknown> | undefined;
  #bytes: Promise<Buffer | undefined> | undefined;

  constructor(request: ReadableRequest, limit: number) {
    this.#request = request;
    this.#limit = limit;
  }

  /**
   * The body's value: what the server's middleware parsed, or else its JSON.
   * `undefined` when there is none. Rejects with an `HttpError`: a `415` for
   * a type other than JSON in UTF-8, or a body still encoded (compressed), a
   * `413` for one over the limit, and a `400` for JSON that is malformed,
   * isn't an object or an array, or has a key that could change an object's
   * prototype. Rejects with an `ApplicationError` when the server's
   * middleware read the bytes, and left nothing it made of them.
   */
  value(): Promise<unknown> {
    return (this.#value ??= this.#readValue());
  }

  /**
   * The bytes as they arrived, empty when there is no body. Rejects with a
   * `413` for more than the limit, and with an `ApplicationError` when the
   * server's middleware took them.
   */
  async raw(): Promise<Buffer> {
    const source = this.#request.body;
    if (source === undefined) return Buffer.alloc(0);
    const { parsed } = source;
    if (parsed instanceof Uint8Array) return asBuffer(parsed);
    const bytes = source.decoded ? undefined : await this.#read(source);
    if (bytes === undefined) throw gone('readRawBody');
    return bytes;
  }

  async #readValue(): Promise<unknown> {
    const { body } = this.#request;
    if (body === undefined) return undefined;
    if (body.parsed !== undefined) return body.parsed;
    assertReadable(this.#request, body.decoded);
    const bytes = await this.#read(body);
    if (bytes === undefined) throw gone('readBody');
    return bytes.length === 0 ? undefined : parseJson(bytes);
  }

  #read(source: BodySource): Promise<Buffer | undefined> {
    return (this.#bytes ??= readBytes(source, this.#limit));
  }
}

function gone(method: string): ApplicationError {
  return new ApplicationError(
    `call.${method}: the body's bytes are gone: middleware, or a plugin, of the server read them (see its engine's docs on bodies).`,
  );
}

/** Throw a `415` unless the headers of `request` say that the body is JSON in UTF-8, and not encoded otherwise. */
function assertReadable(request: ReadableRequest, decoded: boolean): void {
  const type = request.requestHeader('content-type') ?? '';
  if (!isJsonType(type)) {
    throw new HttpError(
      415,
      'The request body must be JSON, with a JSON content type.',
    );
  }
  const charset = charsetOf(type) ?? 'utf-8';
  if (charset !== 'utf-8' && charset !== 'utf8') {
    throw new HttpError(
      415,
      `The request body must be in UTF-8, not ${charset}.`,
    );
  }
  const encoding = request.requestHeader('content-encoding') ?? 'identity';
  if (!decoded && encoding.toLowerCase() !== 'identity') {
    throw new HttpError(
      415,
      `The request body must not be encoded, as ${encoding}.`,
    );
  }
}

async function readBytes(
  { bytes }: BodySource,
  limit: number,
): Promise<Buffer | undefined> {
  if (bytes === undefined) return undefined;
  const chunks = new Chunks();
  try {
    for await (const chunk of bytes) {
      chunks.add(chunk);
      if (chunks.size > limit) break;
    }
  } catch (cause) {
    // The client went away, or sent what a decoder can't read.
    throw (
      toClientHttpError(cause) ??
      new HttpError(400, 'The request body could not be read.', { cause })
    );
  }
  if (chunks.size > limit) {
    throw new HttpError(
      413,
      `The request body is larger than ${String(limit)} bytes.`,
    );
  }
  return chunks.toBuffer();
}

/** How many chunks in a row are merged into one, when they are small. */
const RUN = 256;
/** The average size, in bytes, from which merging chunks saves too little. */
const LARGE = 1024;

/**
 * The chunks of a body so far. The client decides how small they are, down
 * to a byte each, and each takes some 200 bytes of memory beside its own. So
 * small ones are merged as they come: a body takes memory for its size, which
 * the limit bounds, and not for how many chunks it came in.
 */
class Chunks {
  /** How many bytes they have together. */
  size = 0;
  readonly #chunks: Uint8Array[] = [];
  /** How many at the end of `#chunks` came since the last run, and their bytes. */
  #run = 0;
  #runSize = 0;

  add(chunk: Uint8Array): void {
    this.size += chunk.length;
    this.#chunks.push(chunk);
    this.#run += 1;
    this.#runSize += chunk.length;
    if (this.#run < RUN) return;
    if (this.#runSize < RUN * LARGE) {
      const run = this.#chunks.splice(-RUN);
      this.#chunks.push(Buffer.concat(run, this.#runSize));
    }
    this.#run = 0;
    this.#runSize = 0;
  }

  toBuffer(): Buffer {
    const [first] = this.#chunks;
    return first !== undefined && this.#chunks.length === 1
      ? asBuffer(first)
      : Buffer.concat(this.#chunks, this.size);
  }
}

/** `bytes` as a `Buffer`, sharing its memory. */
function asBuffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function parseJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch (cause) {
    throw new HttpError(400, 'The request body is not valid UTF-8.', { cause });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new HttpError(400, 'The request body is not valid JSON.', { cause });
  }
  if (typeof value !== 'object' || value === null) {
    throw new HttpError(400, 'The JSON body must be an object or an array.');
  }
  // Only a body that names one of the keys, maybe with an escape, needs the walk.
  if (/__proto__|constructor|\\u/.test(text) && hasPrototypeKey(value)) {
    throw new HttpError(
      400,
      'The JSON body must not have a "__proto__" or "constructor.prototype" key.',
    );
  }
  return value;
}

/**
 * Whether `value` has a key that would change the prototype of an object it
 * is copied into: `__proto__`, or a `prototype` in a `constructor`. Without
 * recursion, since a small body can be nested very deep.
 */
function hasPrototypeKey(value: object): boolean {
  const left: object[] = [value];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    if (Object.hasOwn(next, '__proto__')) return true;
    for (const [name, member] of Object.entries(next) as [string, unknown][]) {
      if (typeof member !== 'object' || member === null) continue;
      if (name === 'constructor' && Object.hasOwn(member, 'prototype')) {
        return true;
      }
      left.push(member);
    }
  }
  return false;
}

const UNITS = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as const;

/** `limit`, a number of bytes or text such as `'10mb'`, in bytes; throws an `ApplicationError` for anything else. */
export function parseBodyLimit(limit: number | string): number {
  const [, amount, unit = 'b'] =
    /^(\d+(?:\.\d+)?) *(b|kb|mb|gb)?$/i.exec(String(limit)) ?? [];
  const bytes =
    limit === Infinity
      ? Infinity
      : Math.floor(
          Number(amount) * UNITS[unit.toLowerCase() as keyof typeof UNITS],
        );
  if (Number.isNaN(bytes)) {
    throw new ApplicationError(
      `A bodyLimit must be a number of bytes or text such as '10mb', not ${JSON.stringify(limit)}.`,
    );
  }
  return bytes;
}
