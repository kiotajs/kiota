# `@kiotajs/express`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export declare class ExpressEngine implements HttpEngine {
  #private;
  readonly requestKey: Token<Request>;
  readonly responseKey: Token<Response>;
  readonly express: Express;
  constructor(options?: ExpressEngineOptions);
  get server(): Server | undefined;
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress>;
  stop(options?: StopOptions): Promise<void>;
}

export interface ExpressEngineOptions {
  readonly express?: Express;
  readonly createServer?: CreateServer;
}

export declare const ExpressRequestKey: Token<Request>;

export declare const ExpressResponseKey: Token<Response>;

export declare function keepRawBody(
  request: IncomingMessage,
  _response: ServerResponse,
  bytes: Buffer,
): void;

export declare function middleware(
  ...handlers: readonly RequestHandler[]
): InterceptorFunction;
```
