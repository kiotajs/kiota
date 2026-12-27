import type { HttpExchange } from '../../engine/contract.js';
import type { Client, TrustedProxies } from '../../http/client.js';
import { RequestBody, type BodyRequest } from '../../http/body.js';
import type { RequestTarget, RequestView } from '../../http/request.js';

/**
 * What a call reads its request from. Its members are read only when the
 * call's are.
 */
export interface CallSource extends RequestView {
  /** `call.client`. */
  readonly client: Client;
  /** `call.signal`. */
  readonly signal: AbortSignal;
  /** The body's value, for `call.readBody` to check. */
  readBody(): unknown;
  /** The body's bytes, for `call.readRawBody`. */
  readRawBody(): Uint8Array | Promise<Uint8Array>;
}

/** One request of an engine, as its call reads it: each part made when first read, once. */
export class RequestSource implements CallSource, BodyRequest {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly #exchange: HttpExchange;
  readonly #search: string;
  readonly #bodyLimit: number;
  readonly #proxies: TrustedProxies;
  #client: Client | undefined;
  #query: URLSearchParams | undefined;
  #headers: Headers | undefined;
  #signal: AbortSignal | undefined;
  #reader: RequestBody | undefined;

  constructor(
    exchange: HttpExchange,
    { path, search }: RequestTarget,
    params: Readonly<Record<string, string>>,
    bodyLimit: number,
    proxies: TrustedProxies,
  ) {
    this.method = exchange.method;
    this.path = path;
    this.params = params;
    this.#exchange = exchange;
    this.#search = search;
    this.#bodyLimit = bodyLimit;
    this.#proxies = proxies;
  }

  get query(): URLSearchParams {
    return (this.#query ??= new URLSearchParams(this.#search));
  }

  get headers(): Headers {
    return (this.#headers ??= this.#exchange.headers);
  }

  /** One header, for the body's checks: without `headers`, where the engine can. */
  requestHeader(name: string): string | undefined {
    const exchange = this.#exchange;
    return exchange.requestHeader === undefined
      ? (this.headers.get(name) ?? undefined)
      : exchange.requestHeader(name);
  }

  get client(): Client {
    return (this.#client ??= this.#proxies.clientOf(
      this.#exchange.connection,
      this.headers,
    ));
  }

  get signal(): AbortSignal {
    return (this.#signal ??= this.#exchange.signal);
  }

  get body(): BodyRequest['body'] {
    return this.#exchange.body;
  }

  readBody(): Promise<unknown> {
    return this.#body().value();
  }

  readRawBody(): Promise<Uint8Array> {
    return this.#body().raw();
  }

  /**
   * Whether `error` is the reason `signal` aborted with, as `fetch` and
   * `throwIfAborted()` reject: the client left, and cut the request short.
   */
  wasCutBy(error: unknown): boolean {
    const signal = this.#signal;
    return signal !== undefined && signal.aborted && error === signal.reason;
  }

  #body(): RequestBody {
    return (this.#reader ??= new RequestBody(this, this.#bodyLimit));
  }
}
