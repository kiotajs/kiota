# `@kiotajs/testing/engine`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export interface EngineCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}

export declare class EngineCheckError extends Error {
  readonly name = 'EngineCheckError';
}

export interface EngineCheckRequest {
  readonly method: HttpMethod;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly json?: unknown;
  readonly body?: string | Uint8Array;
  readonly signal?: AbortSignal;
}

export interface EngineCheckResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
}

export interface EngineHarness {
  create(): HttpEngine;
  readonly send?: (
    engine: HttpEngine,
    address: ApplicationAddress,
    request: EngineCheckRequest,
  ) => Promise<EngineCheckResponse>;
}

export declare function engineChecks(
  harness: EngineHarness,
): readonly EngineCheck[];
```
