# `@kiotajs/fastify`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export declare class FastifyEngine implements HttpEngine {
  #private;
  readonly requestKey: Token<FastifyRequest>;
  readonly responseKey: Token<FastifyReply>;
  readonly fastify: FastifyInstance;
  constructor(options?: FastifyEngineOptions);
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress>;
  stop(options?: StopOptions): Promise<void>;
}

export interface FastifyEngineOptions extends Omit<
  FastifyServerOptions,
  EngineOption
> {
  readonly http?: HttpServerOptions | null;
  readonly https?: HttpsServerOptions | null;
}

export declare const FastifyReplyKey: Token<FastifyReply>;

export declare const FastifyRequestKey: Token<FastifyRequest>;
```

Named by the above, and not exported:

```ts
type EngineOption =
  | 'allowUnsafeRegex'
  | 'bodyLimit'
  | 'caseSensitive'
  | 'frameworkErrors'
  | 'ignoreDuplicateSlashes'
  | 'ignoreTrailingSlash'
  | 'maxParamLength'
  | 'querystringParser'
  | 'useSemicolonDelimiter';
```
