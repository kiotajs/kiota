# `@kiotajs/testing`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export { LogLevel } from '@kiotajs/core';

export { TestCall } from '@kiotajs/core/testing';

export { TestCallOptions } from '@kiotajs/core/testing';

export { testCall } from '@kiotajs/core/testing';

export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly fields: LogFields;
}

export interface TestClient extends AsyncDisposable {
  readonly url: string;
  request(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  get(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  post(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  put(path: string, init?: TestClientRequestInit): Promise<TestClientResponse>;
  patch(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  delete(
    path: string,
    init?: TestClientRequestInit,
  ): Promise<TestClientResponse>;
  with(defaults: TestClientDefaults): TestClient;
  close(): Promise<void>;
}

export interface TestClientDefaults {
  readonly headers?: ConstructorParameters<typeof Headers>[0];
}

export interface TestClientOptions {
  readonly host?: string;
}

export interface TestClientRequestInit extends RequestInit {
  readonly json?: unknown;
}

export interface TestClientResponse extends Response {
  json<T = unknown>(): Promise<T>;
}

export declare class TestEngine implements HttpEngine {
  #private;
  readonly requestKey: Token<TestRequest>;
  readonly responseKey: Token<TestResponse>;
  protected exchange(
    request: TestRequest,
    response: TestResponse,
  ): HttpExchange;
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress>;
  stop(options?: StopOptions): Promise<void>;
  call(
    method: HttpMethod,
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse>;
  get(path: string, options?: TestEngineRequestOptions): Promise<TestResponse>;
  post(path: string, options?: TestEngineRequestOptions): Promise<TestResponse>;
  put(path: string, options?: TestEngineRequestOptions): Promise<TestResponse>;
  patch(
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse>;
  delete(
    path: string,
    options?: TestEngineRequestOptions,
  ): Promise<TestResponse>;
}

export interface TestEngineRequestOptions {
  readonly json?: unknown;
  readonly body?: unknown;
  readonly rawBody?: Uint8Array | string;
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  readonly connection?: Partial<HttpConnection>;
  readonly signal?: AbortSignal;
}

export interface TestLogger extends Logger {
  readonly entries: readonly LogEntry[];
  lines(level?: LogLevel): string[];
  clear(): void;
  isLevelEnabled(level: LogLevel): boolean;
}

export interface TestLoggerOptions {
  readonly level?: LogLevel;
  readonly print?: LogLevel | false;
}

export interface TestRequest {
  readonly method: HttpMethod;
  readonly url: string;
  readonly headers: Headers;
  readonly connection: HttpConnection;
  readonly body: unknown;
  readonly rawBody: Uint8Array;
  readonly signal?: AbortSignal;
}

export declare const TestRequestKey: Token<TestRequest>;

export interface TestResponse {
  sent: boolean;
  status: number;
  headers: Record<string, string | readonly string[]>;
  body: unknown;
}

export declare const TestResponseKey: Token<TestResponse>;

export declare function testClient(
  app: Startable,
  options?: TestClientOptions,
): Promise<TestClient>;

export declare function testLogger(options?: TestLoggerOptions): TestLogger;
```

Named by the above, and not exported:

```ts
export interface Startable {
  start(options: ListenOptions): Promise<ApplicationAddress>;
  stop(): Promise<void>;
}
```
