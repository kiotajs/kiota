# `@kiotajs/core/testing`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export interface TestCall<T extends CallFields = CallFields>
  extends Call<T>, AsyncDisposable {
  readonly responseHeaders: ResponseHeaders;
  dispose(): Promise<void>;
}

export interface TestCallOptions<
  P extends object = Params,
  In extends CallInput = CallInput,
> {
  readonly method?: string;
  readonly path?: string;
  readonly params?: P;
  readonly query?: ConstructorParameters<typeof URLSearchParams>[0];
  readonly headers?: ConstructorParameters<typeof Headers>[0];
  readonly client?: Partial<Client>;
  readonly body?: unknown;
  readonly rawBody?: Uint8Array | string;
  readonly signal?: AbortSignal;
  readonly input?: In;
  readonly route?: RouteInfo;
  readonly container?: Container;
  readonly log?: Logger;
}

export declare function sentBytes(body: unknown): Uint8Array;

export declare function sentValue(body: unknown): unknown;

export declare function testCall<
  P extends object = Params,
  const In extends CallInput = CallInput,
>(
  options?: TestCallOptions<P, In>,
): TestCall<{
  params: P;
  input: In;
}>;
```
