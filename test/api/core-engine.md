# `@kiotajs/core/engine`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export { HttpEngine } from '@kiotajs/core';

export { HttpMethod } from '@kiotajs/core';

export { ListenOptions } from '@kiotajs/core';

export { RequestView } from '@kiotajs/core';

export { StopOptions } from '@kiotajs/core';

export interface BodySource {
  readonly parsed: unknown;
  readonly bytes: AsyncIterable<Uint8Array> | Iterable<Uint8Array> | undefined;
  readonly decoded: boolean;
}

export type BodyStream = Readable | ReadableStream | Blob;

export interface EncodedResponse {
  readonly status: number;
  readonly headers: ResponseHeaders;
  readonly body: string | Uint8Array | BodyStream | undefined;
}

export interface HttpApp {
  match(method: string, url: string): HttpMatch | undefined;
  handle(exchange: HttpExchange, match?: HttpMatch): Promise<void>;
  handleUnmatched(exchange: HttpExchange, error?: unknown): Promise<void>;
  fail(exchange: HttpExchange, error: unknown): Promise<void>;
}

export interface HttpConnection {
  readonly address: string | undefined;
  readonly secure: boolean;
}

export interface HttpExchange extends BodyRequest {
  readonly request: unknown;
  readonly response: unknown;
  readonly method: string;
  readonly url: string;
  readonly connection: HttpConnection;
  readonly headers: Headers;
  readonly body: BodyRequest['body'];
  readonly signal: AbortSignal;
  readonly status: number;
  readonly headersSent: boolean;
  header(name: string): string | readonly string[] | undefined;
  send(response: EncodedResponse): Promise<void>;
  finished(): Promise<void>;
  cut(): boolean;
}

export interface HttpMatch {
  readonly params: Readonly<Record<string, string>>;
}

export interface ListenAddress {
  readonly host: string;
  readonly port: number;
  readonly secure?: boolean;
}

export declare function toClientHttpError(
  error: unknown,
): HttpError | undefined;
```

Named by the above, and not exported:

```ts
export interface BodyRequest {
  readonly headers: Headers;
  requestHeader?(name: string): string | undefined;
  readonly body: BodySource | undefined;
}
```
