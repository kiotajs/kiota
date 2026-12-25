# `@kiotajs/openapi`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export type JsonSchema = Record<string, unknown>;

export type JsonSchemaConverter = (
  schema: Schema<unknown>,
  io: 'input' | 'output',
) => JsonSchema | undefined;

export type OpenApiDocument = Record<string, unknown> & {
  readonly openapi: string;
  readonly info: OpenApiInfo;
  readonly paths: Record<string, Record<string, unknown>>;
  readonly components?: Record<string, unknown> & {
    readonly schemas?: Record<string, JsonSchema>;
  };
};

export interface OpenApiInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  readonly [field: string]: unknown;
}

export interface OpenApiModuleOptions extends OpenApiOptions {
  readonly path?: string | false;
  readonly onBuild?: (document: OpenApiDocument) => unknown;
}

export interface OpenApiOptions {
  readonly info: OpenApiInfo;
  readonly servers?: readonly Readonly<Record<string, unknown>>[];
  readonly include?: (route: RouteInfo) => boolean;
  readonly toJsonSchema?: JsonSchemaConverter;
  readonly document?: Readonly<Record<string, unknown>>;
  readonly onWarning?: (message: string) => void;
}

export declare function buildOpenApi(
  routes: readonly RouteInfo[],
  options: OpenApiOptions,
): OpenApiDocument;

export declare function openapi(options: OpenApiModuleOptions): Module;
```
