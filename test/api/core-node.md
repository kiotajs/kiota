# `@kiotajs/core/node`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export type CreateServer = (listener: RequestListener) => Server;

export declare class NodeEngine implements HttpEngine {
  #private;
  readonly requestKey: Token<IncomingMessage>;
  readonly responseKey: Token<ServerResponse>;
  constructor(options?: NodeEngineOptions);
  get server(): Server | undefined;
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress>;
  stop(options?: StopOptions): Promise<void>;
}

export interface NodeEngineOptions {
  readonly createServer?: CreateServer;
}

export declare class NodeExchange<
  Req extends IncomingMessage = IncomingMessage,
  Res extends ServerResponse = ServerResponse,
> implements HttpExchange {
  readonly request: Req;
  readonly response: Res;
  readonly method: string;
  readonly url: string;
  constructor(request: Req, response: Res);
  get connection(): HttpConnection;
  get headers(): Headers;
  requestHeader(name: string): string | undefined;
  get body(): BodySource | undefined;
  get signal(): AbortSignal;
  get status(): number;
  get headersSent(): boolean;
  header(name: string): string | readonly string[] | undefined;
  send(response: EncodedResponse): Promise<void>;
  finished(): Promise<void>;
  cut(): boolean;
}

export declare const NodeRequestKey: Token<IncomingMessage>;

export declare const NodeResponseKey: Token<ServerResponse>;

export declare class NodeServer {
  #private;
  constructor(create?: CreateServer);
  get server(): Server | undefined;
  listen(
    listener: RequestListener,
    { port, host }: ListenOptions,
  ): Promise<ListenAddress>;
  stop(timeout?: number): Promise<void>;
}

export declare class ServerConnections {
  #private;
  constructor(server: Server);
  track(request: IncomingMessage, response: ServerResponse): void;
  stop(timeout?: number): Promise<void>;
}

export declare function asStream(body: BodyStream): Readable;

export declare function discardStream(stream: Readable): void;

export declare function requestBody(
  request: IncomingMessage,
): BodySource | undefined;

export declare function requestConnection(
  request: IncomingMessage,
): HttpConnection;

export declare function requestHeader(
  request: IncomingMessage,
  name: string,
): string | undefined;

export declare function requestHeaders(request: IncomingMessage): Headers;

export declare function responseFinished(
  response: ServerResponse,
): Promise<void>;

export declare function responseSignal(response: ServerResponse): AbortSignal;
```
