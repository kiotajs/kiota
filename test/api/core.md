# `@kiotajs/core`

The public API, recorded by `pnpm run api`. Don't edit it by hand.

```ts
export type AbstractConstructor<T> = abstract new (...args: never[]) => T;

export declare class Application<E extends HttpEngine = HttpEngine>
  extends RouteBuilder
  implements ApplicationSetup, AsyncDisposable
{
  #private;
  readonly container: Container;
  readonly engine: E;
  readonly log: Logger;
  constructor(engine: E, options?: ApplicationOptions);
  get stopSignal(): AbortSignal;
  routes(): readonly RouteInfo[];
  config(key: ConfigKey<unknown>): this;
  onStart(hook: LifecycleHook): this;
  onReady(hook: ReadyHook): this;
  onStopping(hook: LifecycleHook): this;
  onStopped(hook: LifecycleHook): this;
  onResponse(hook: ResponseHook): this;
  start(options?: ListenOptions): Promise<ApplicationAddress>;
  stop(options?: StopOptions): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface ApplicationAddress extends ListenAddress {
  readonly url: string;
}

export declare class ApplicationError extends Error {
  readonly name = 'ApplicationError';
}

export interface ApplicationOptions {
  readonly container?: Container;
  readonly stopTimeout?: number;
  readonly bodyLimit?: number | string;
  readonly trustProxy?:
    readonly string[] | ((container: Resolver) => readonly string[]);
  readonly config?: ConfigSources;
  readonly log?: Logger;
  readonly onResponseMismatch?: ResponseMismatch;
}

export interface ApplicationSetup extends RouteGroup {
  routes(): readonly RouteInfo[];
  readonly container: Container;
  readonly log: Logger;
  readonly stopSignal: AbortSignal;
  config(key: ConfigKey<unknown>): this;
  onStart(hook: LifecycleHook): this;
  onReady(hook: ReadyHook): this;
  onStopping(hook: LifecycleHook): this;
  onStopped(hook: LifecycleHook): this;
  onResponse(hook: ResponseHook): this;
}

export interface BuildFailure {
  readonly key: Key;
  readonly error: unknown;
}

export interface BuildOptions {
  readonly scopeKeys?: Iterable<Key>;
}

export interface Call<T extends CallFields = CallFields> extends Omit<
  RequestView,
  'params'
> {
  readonly params: T extends {
    readonly params: infer P;
  }
    ? P
    : Params;
  readonly input: T extends {
    readonly input: infer In;
  }
    ? In
    : CallInput;
  readonly route: RouteInfo | undefined;
  readonly scope: Scope;
  readBody<T>(this: void, schema: Schema<T>): Promise<T>;
  readRawBody(this: void): Promise<Uint8Array>;
  readonly client: Client;
  readonly signal: AbortSignal;
  setHeader(this: void, name: string, value: string): void;
  appendHeader(this: void, name: string, value: string): void;
  readonly log: Logger;
  addLogFields(this: void, fields: LogFields): void;
}

export interface CallFields {
  readonly params?: object;
  readonly input?: CallInput;
}

export interface CallInput {
  readonly body?: unknown;
  readonly query?: unknown;
  readonly params?: unknown;
}

export declare const CallKey: Token<Call>;

export declare class CircularDependencyError extends ContainerError {
  readonly path: readonly Key[];
  name: string;
  constructor(path: readonly Key[], sites?: RegistrationSites);
}

export interface Client {
  readonly address: string | undefined;
  readonly protocol: 'http' | 'https';
  readonly host: string | undefined;
}

export declare class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];
  readonly name = 'ConfigError';
  constructor(issues: readonly ConfigIssue[], options?: ErrorOptions);
}

export interface ConfigIssue extends ValidationIssue {
  readonly key?: string;
}

export declare class ConfigKey<T> extends Token<T> {
  readonly schema: Schema<T, ConfigSource>;
  readonly section: string | undefined;
  constructor(
    description: string,
    schema: Schema<T, ConfigSource>,
    options?: ConfigKeyOptions,
  );
}

export interface ConfigKeyOptions {
  readonly section?: string | undefined;
}

export type ConfigSource = Readonly<Record<string, unknown>>;

export type ConfigSources = ConfigSource | readonly ConfigSource[];

export interface ConsoleLoggerOptions {
  readonly level?: LogLevel;
}

export type Constructor<T, A extends readonly unknown[] = never[]> = new (
  ...args: A
) => T;

export declare class Container extends BaseResolver {
  #private;
  constructor();
  value<T>(key: Key<T>, value: NoInfer<T>, options?: ValueOptions): this;
  factory<T, const K extends readonly Key[]>(
    key: Key<T>,
    deps: K,
    factory: (...services: Injected<K>) => NoInfer<T>,
    options?: RegistrationOptions<NoInfer<T>>,
  ): this;
  factory<T>(
    key: Key<T>,
    factory: Factory<T>,
    options?: RegistrationOptions<NoInfer<T>>,
  ): this;
  class<T>(ctor: Constructor<T, []>, options?: RegistrationOptions<T>): this;
  class<T, A extends readonly unknown[]>(
    ctor: Constructor<T, A>,
    deps: NoInfer<DependencyKeys<A>>,
    options?: RegistrationOptions<T>,
  ): this;
  class<T>(
    key: Key<T>,
    ctor: Constructor<T, []>,
    options?: RegistrationOptions<T>,
  ): this;
  class<T, A extends readonly unknown[]>(
    key: Key<T>,
    ctor: Constructor<NoInfer<T>, A>,
    deps: NoInfer<DependencyKeys<A>>,
    options?: RegistrationOptions<T>,
  ): this;
  alias<T>(
    key: Key<T>,
    target: Key<NoInfer<T>>,
    options?: OverrideOptions,
  ): this;
  build(options?: BuildOptions): Promise<void>;
  observe(observer: ContainerObserver): () => void;
  createScope(): Scope;
  withScope<T>(work: (scope: Scope) => T | Promise<T>): Promise<T>;
  dispose(): Promise<void>;
}

export declare class ContainerBuildError extends ContainerError {
  readonly failures: readonly BuildFailure[];
  name: string;
  constructor(failures: readonly BuildFailure[]);
}

export declare class ContainerError extends Error {
  name: string;
  readonly sites: RegistrationSites;
  constructor(
    message: string,
    options?: {
      cause?: unknown;
      sites?: RegistrationSites | undefined;
    },
  );
}

export type ContainerEvent =
  | {
      readonly status: 'begin';
      readonly phase: 'create' | 'dispose';
      readonly key: Key;
      readonly lifetime: Lifetime;
    }
  | {
      readonly status: 'end';
      readonly phase: 'create' | 'dispose';
      readonly key: Key;
      readonly lifetime: Lifetime;
      readonly duration: number;
      readonly error?: unknown;
    };

export type ContainerObserver = (event: ContainerEvent) => void;

export declare class DisposedError extends ContainerError {
  name: string;
}

export type Disposer<T> = (instance: T) => unknown;

export type ExceptionHandler<Err = unknown> = (
  error: Err,
  call: Call,
) => unknown;

export type Factory<T> = (resolver: Resolver) => T;

export type GroupDoc = Pick<
  RouteDoc,
  'tags' | 'deprecated' | 'hidden' | 'security' | 'extensions'
>;

export interface GroupOptions {
  readonly responses?: RouteResponses;
  readonly docs?: GroupDoc;
}

export interface Handler<T extends CallFields = CallFields, R = unknown> {
  handle(call: Call<T>): R;
}

export type HandlerFunction<T extends CallFields = CallFields, R = unknown> = (
  call: Call<T>,
) => R;

export type HandlerLike<T extends CallFields = CallFields, R = unknown> =
  HandlerFunction<T, R> | Handler<T, R> | ServiceRef<Handler<T, R>>;

export interface HttpEngine {
  readonly requestKey: Key;
  readonly responseKey: Key;
  start(app: HttpApp, options: ListenOptions): Promise<ListenAddress>;
  stop(options?: StopOptions): Promise<void>;
}

export declare class HttpError extends Error {
  #private;
  readonly status: number;
  readonly name = 'HttpError';
  readonly type: string;
  readonly title: string;
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly headers: ResponseHeaders;
  constructor(status: number, message?: string, options?: HttpErrorOptions);
  toReply(): Reply;
}

export interface HttpErrorOptions {
  readonly type?: string;
  readonly title?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
  readonly headers?: ResponseHeaders;
}

export type HttpMethod =
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export type Injected<K extends readonly Key[]> = {
  -readonly [I in keyof K]: K[I] extends Token<infer T>
    ? T
    : K[I] extends abstract new (...args: never[]) => infer T
      ? T
      : unknown;
};

export interface Interceptor {
  intercept(call: Call, next: Handler): unknown;
}

export type InterceptorFunction = (call: Call, next: Handler) => unknown;

export type InterceptorLike =
  InterceptorFunction | Interceptor | ServiceRef<Interceptor>;

export type Key<T = unknown> = Token<T> | AbstractConstructor<T>;

export type LifecycleHook = () => unknown;

export type Lifetime = 'singleton' | 'transient' | 'scoped';

export interface ListenOptions {
  readonly port?: number;
  readonly host?: string;
}

export type LogFields = Readonly<Record<string, unknown>>;

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface LogMethod {
  (message: string): void;
  (fields: LogFields, message: string): void;
}

export interface Logger {
  readonly trace: LogMethod;
  readonly debug: LogMethod;
  readonly info: LogMethod;
  readonly warn: LogMethod;
  readonly error: LogMethod;
  isLevelEnabled?(level: LogLevel): boolean;
  child?(fields: LogFields): Logger;
}

export declare const LoggerKey: Token<Logger>;

export type Module = (app: ApplicationSetup) => void;

export declare class NotRegisteredError extends ContainerError {
  readonly key: Key;
  name: string;
  constructor(
    key: Key,
    path?: readonly Key[],
    sites?: RegistrationSites,
    singleton?: Key,
    scopeValue?: boolean,
  );
}

export interface OverrideOptions {
  readonly override?: boolean;
}

export type Params = Readonly<Record<string, string>>;

export type PathParams<Path extends string> = string extends Path
  ? Params
  : {
      readonly [Name in Names<Path>]: string;
    };

export type PathSegment =
  | {
      readonly kind: 'literal';
      readonly text: string;
    }
  | {
      readonly kind: 'param';
      readonly name: string;
    }
  | {
      readonly kind: 'wildcard';
      readonly name: string;
    };

export type ProblemOptions = Pick<HttpErrorOptions, 'type' | 'title'>;

export interface ReadConfigOptions extends ConfigKeyOptions {
  readonly from?: ConfigSources;
}

export type ReadyHook = (address: ApplicationAddress) => unknown;

export declare class RegistrationError extends ContainerError {
  name: string;
}

export type RegistrationOptions<T = unknown> = ValueOptions &
  (
    | {
        readonly lifetime: 'transient';
        readonly dispose?: never;
      }
    | {
        readonly lifetime?: 'singleton' | 'scoped';
        readonly dispose?: Disposer<Awaited<T>>;
      }
  );

export type RegistrationSites = ReadonlyMap<Key, string>;

export declare class Reply<
  Status extends number | undefined = number | undefined,
  Body = unknown,
> {
  readonly status: Status;
  readonly body: Body;
  readonly headers: ResponseHeaders;
  private readonly kiotaReply;
  constructor(status: Status, body: Body, headers?: ResponseHeaders);
}

export declare const RequestLoggerKey: Token<Logger>;

export interface RequestView {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly headers: Headers;
}

export interface Resolver {
  get<T>(key: Key<T>): T;
  getOptional<T>(key: Key<T>): T | undefined;
  getAll<T>(key: Key<T>): T[];
  has(key: Key): boolean;
}

export type ResponseHeaders = Readonly<
  Record<string, string | readonly string[]>
>;

export type ResponseHook = (call: Call, info: ResponseInfo) => unknown;

export interface ResponseInfo {
  readonly status: number | undefined;
  readonly error?: unknown;
  readonly duration: number;
}

export type ResponseMismatch = 'throw' | 'warn' | ResponseMismatchHandler;

export type ResponseMismatchHandler = (
  error: ResponseValidationError,
  body: unknown,
  call: Call,
) => unknown;

export type ResponseSpec =
  | StandardSchema
  | {
      readonly description?: string;
      readonly schema?: StandardSchema;
      readonly contentType?: string;
      readonly headers?: Readonly<
        Record<
          string,
          {
            readonly description?: string;
            readonly schema?: StandardSchema;
          }
        >
      >;
    };

export declare class ResponseValidationError extends Error {
  readonly route: string;
  readonly status: number;
  readonly issues: readonly ValidationIssue[];
  readonly documented?: readonly number[] | undefined;
  readonly name = 'ResponseValidationError';
  constructor(
    route: string,
    status: number,
    issues: readonly ValidationIssue[],
    documented?: readonly number[] | undefined,
  );
}

export interface RouteDoc {
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly operationId?: string;
  readonly deprecated?: boolean;
  readonly hidden?: boolean;
  readonly security?: readonly SecurityRequirement[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export interface RouteGroup<Prefix extends string = ''> {
  readonly prefix: Prefix extends '' ? string : Prefix;
  intercept(interceptor: InterceptorLike): this;
  declareScopeValue(key: Key): this;
  install(module: Module): this;
  route<Path extends string, R>(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<Prefix, Path, NoOptions, R>,
  ): this;
  route<Path extends string, const O extends RouteOptions, R>(
    method: HttpMethod,
    path: Path,
    options: O,
    handler: RouteHandler<Prefix, Path, O, R>,
  ): this;
  readonly get: AddRoute<Prefix, this>;
  readonly post: AddRoute<Prefix, this>;
  readonly put: AddRoute<Prefix, this>;
  readonly patch: AddRoute<Prefix, this>;
  readonly delete: AddRoute<Prefix, this>;
  group<Path extends string>(
    prefix: Path,
    define: (group: RouteGroup<JoinPath<Prefix, NoInfer<Path>>>) => void,
  ): this;
  group<Path extends string>(
    prefix: Path,
    options: GroupOptions,
    define: (group: RouteGroup<JoinPath<Prefix, NoInfer<Path>>>) => void,
  ): this;
  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err>,
  ): this;
  exception(
    type: AbstractConstructor<unknown>,
    status: number,
    options?: ProblemOptions,
  ): this;
}

export interface RouteInfo extends RouteInputSchemas {
  readonly method: HttpMethod;
  readonly path: string;
  readonly segments: readonly PathSegment[];
  readonly responses?: RouteResponses;
  readonly docs: RouteDoc;
}

export interface RouteInputSchemas {
  readonly body?: Schema<unknown>;
  readonly query?: Schema<unknown>;
  readonly params?: Schema<unknown>;
}

export interface RouteOptions extends RouteInputSchemas {
  readonly interceptors?: readonly InterceptorLike[];
  readonly bodyLimit?: number | string;
  readonly responses?: RouteResponses;
  readonly docs?: RouteDoc;
}

export interface RouteResponses {
  readonly [status: number]: ResponseSpec;
  readonly default?: ResponseSpec;
}

export type Schema<T, In = unknown> =
  StandardSchema<T> | ((value: In) => T | Promise<T>);

export declare class Scope extends BaseResolver {
  #private;
  value<T>(key: Key<T>, value: NoInfer<T>): this;
  dispose(): Promise<void>;
}

export declare class ScopeError extends ContainerError {
  readonly key: Key;
  name: string;
  constructor(
    key: Key,
    path?: readonly Key[],
    sites?: RegistrationSites,
    singleton?: Key,
  );
}

export type SecurityRequirement = Readonly<Record<string, readonly string[]>>;

export declare class ServiceNotCreatedError extends ContainerError {
  name: string;
  readonly key: Key | undefined;
  constructor(path: readonly Key[], cause: unknown, sites?: RegistrationSites);
}

export declare class ServiceRef<T> {
  #private;
  constructor(key: Key<T>);
  get key(): Key<T>;
}

export interface StandardSchema<T = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => SchemaResult<T> | Promise<SchemaResult<T>>;
    readonly types?:
      | {
          readonly input: unknown;
          readonly output: T;
        }
      | undefined;
  };
}

export interface StopOptions {
  readonly timeout?: number;
}

export declare const StopSignalKey: Token<AbortSignal>;

export declare class Token<T> {
  readonly description: string;
  protected readonly type: T;
  constructor(description: string);
  toString(): string;
}

export declare class ValidationError extends Error {
  readonly name = 'ValidationError';
  readonly issues: readonly ValidationIssue[];
  constructor(
    issues: string | readonly ValidationIssue[],
    options?: ErrorOptions,
  );
}

export interface ValidationIssue {
  readonly message: string;
  readonly path: readonly (string | number)[];
}

export interface ValueOptions extends OverrideOptions {
  readonly multi?: boolean;
}

export declare function consoleLogger(options?: ConsoleLoggerOptions): Logger;

export declare function etag(): InterceptorFunction;

export declare function inject<
  const K extends readonly Key[],
  A extends readonly unknown[],
  R,
>(keys: K, fn: (...args: [...Injected<K>, ...A]) => R): (...args: A) => R;

export declare function logMethods(
  write: (level: LogLevel, fields: LogFields, message: string) => void,
): Pick<Logger, LogLevel>;

export declare function mergeConfig(sources: ConfigSources): ConfigSource;

export declare function readConfig<T>(
  schema: Schema<T, ConfigSource> | ConfigKey<T>,
  options?: ReadConfigOptions,
): Promise<T>;

export declare function reply<Status extends number, Body = undefined>(
  status: Status,
  body?: Body,
  headers?: ResponseHeaders,
): Reply<Status, Body>;

export declare const respondsItself: unique symbol;

export declare function service<T>(key: Key<T>): ServiceRef<T>;

export declare function toList(value: unknown): unknown;

export declare function withLogFields(log: Logger, fields: LogFields): Logger;
```

Named by the above, and not exported:

```ts
export interface AddRoute<Prefix extends string, Group> {
  <Path extends string, R>(
    path: Path,
    handler: RouteHandler<Prefix, Path, NoOptions, R>,
  ): Group;
  <Path extends string, const O extends RouteOptions, R>(
    path: Path,
    options: O,
    handler: RouteHandler<Prefix, Path, O, R>,
  ): Group;
}

type At<Path extends string> = Path extends '' ? 'the body' : Path;

export declare abstract class BaseResolver
  implements Resolver, AsyncDisposable
{
  #private;
  protected constructor(resolver: Resolver);
  get<T>(key: Key<T>): T;
  getOptional<T>(key: Key<T>): T | undefined;
  getAll<T>(key: Key<T>): T[];
  has(key: Key): boolean;
  abstract dispose(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

type BodyMismatch<Responses, Status, Body> = Body extends Unchecked
  ? never
  : IsOpaque<Body> extends true
    ? never
    : undefined extends Body
      ? never
      : [DocKey<Responses, Status>] extends [never]
        ? UndocumentedSuccess<Responses, Status>
        : SchemaMismatch<
            Status,
            JsonOf<Body>,
            DocSchema<Responses[DocKey<Responses, Status>]>
          >;

export type BodyProblem<Json, Input> = [Misfit<Json, Input, '', []>] extends [
  never,
]
  ? 'the body does not fit the schema'
  : Misfit<Json, Input, '', []>;

export type CheckReturn<O, R> = unknown extends R
  ? unknown
  : [ReturnMismatch<ResponsesOf<O>, Awaited<R>>] extends [never]
    ? unknown
    : {
        readonly 'kiota: the handler returns a body its responses do not document': ReturnMismatch<
          ResponsesOf<O>,
          Awaited<R>
        >;
      };

export type DependencyKeys<A extends readonly unknown[]> = {
  readonly [I in keyof A]: Key<A[I]>;
};

type DocKey<Responses, Status> = Status extends keyof Responses
  ? Status
  : Text<Status> extends keyof Responses
    ? Text<Status>
    : IsOtherSuccess<Responses, Status> extends true
      ? Extract<keyof Responses, 'default'>
      : never;

type DocSchema<D> = D extends {
  readonly '~standard': unknown;
}
  ? D
  : D extends {
        readonly schema: infer S;
      }
    ? S extends {
        readonly '~standard': unknown;
      }
      ? S
      : never
    : never;

type Field<Path extends string, K extends string> = Path extends ''
  ? K
  : `${Path}.${K}`;

type FieldMisfit<
  J,
  I,
  Path extends string,
  Depth extends 0[],
> = string extends keyof I
  ? Misfit<J[keyof J], I[keyof I], `${Path}[key]`, Depth>
  : {
      [K in keyof I & string]-?: K extends keyof J
        ? unknown extends J[K]
          ? Misfit<J[K], I[K], Field<Path, K>, Depth>
          : undefined extends J[K]
            ? undefined extends I[K]
              ? Misfit<Exclude<J[K], undefined>, I[K], Field<Path, K>, Depth>
              : `${Field<Path, K>}: may be missing`
            : Misfit<J[K], I[K], Field<Path, K>, Depth>
        : undefined extends I[K]
          ? never
          : `${Field<Path, K>}: is missing`;
    }[keyof I & string];

type Fits<Json, Input> = [Json] extends [Input] ? true : false;

type FitsSome<Responses, S, Body> = S extends unknown
  ? [BodyMismatch<Responses, S, Body>] extends [never]
    ? true
    : never
  : never;

type Fn = (...args: never[]) => unknown;

export type InputOf<O extends RouteInputSchemas> = {
  readonly [
    K in keyof O as K extends keyof RouteInputSchemas
      ? undefined extends O[K]
        ? never
        : K
      : never
  ]: SchemaOutput<O[K]>;
};

type IsOpaque<Body> = object extends Body
  ? [keyof Body] extends [never]
    ? true
    : false
  : false;

type IsOtherSuccess<Responses, Status> = [SuccessOf<Responses>] extends [never]
  ? false
  : Text<Status> extends SuccessOf<Responses>
    ? false
    : Text<Status> extends `2${string}`
      ? true
      : false;

type IsUnion<T, All = T> = [T] extends [never]
  ? false
  : T extends unknown
    ? [All] extends [T]
      ? false
      : true
    : never;

export type JoinPath<Prefix extends string, Path extends string> = Joined<
  TrimSlashes<Prefix>,
  Path
>;

type Joined<Head extends string, Path extends string> = Path extends '' | '/'
  ? Head extends ''
    ? '/'
    : Head
  : Path extends `/${string}`
    ? `${Head}${Path}`
    : `${Head}/${Path}`;

type JsonItem<T> = unknown extends T
  ? T
  : T extends undefined | Fn | symbol
    ? null
    : JsonOf<T>;

type JsonObject<T> = Simplify<
  {
    [
      K in keyof T as K extends string | number
        ? T[K] extends Fn
          ? never
          : MaybeLeftOut<T[K]> extends true
            ? never
            : K
        : never
    ]: JsonOf<T[K]>;
  } & {
    [
      K in keyof T as K extends string | number
        ? T[K] extends Fn
          ? never
          : MaybeLeftOut<T[K]> extends true
            ? K
            : never
        : never
    ]?: JsonOf<Exclude<T[K], undefined>>;
  }
>;

export type JsonOf<T> = unknown extends T
  ? T
  : T extends {
        toJSON(...args: never[]): infer J;
      }
    ? JsonOf<J>
    : T extends string | number | boolean | null
      ? T
      : T extends readonly unknown[]
        ? {
            -readonly [I in keyof T]: JsonItem<T[I]>;
          }
        : T extends object
          ? JsonObject<T>
          : never;

type Kind<T> = T extends string
  ? string extends T
    ? 'a string'
    : `'${T}'`
  : T extends number
    ? number extends T
      ? 'a number'
      : `${T}`
    : T extends boolean | null
      ? `${T}`
      : 'this';

type Lists<I> = Extract<I, readonly unknown[]>;

type MaxDepth = 8;

type MaybeLeftOut<V> = unknown extends V
  ? false
  : undefined extends V
    ? true
    : false;

type Misfit<J, I, Path extends string, Depth extends 0[]> = [J] extends [I]
  ? never
  : unknown extends J
    ? `${At<Path>}: is unknown`
    : Depth['length'] extends MaxDepth
      ? `${At<Path>}: does not fit`
      : J extends I
        ? never
        : J extends readonly (infer Item)[]
          ? [Lists<I>] extends [never]
            ? `${At<Path>}: can't be an array`
            : Lists<I> extends readonly (infer Allowed)[]
              ? Misfit<Item, Allowed, `${Path}[]`, [...Depth, 0]>
              : never
          : J extends object
            ? [Objects<I>] extends [never]
              ? `${At<Path>}: can't be an object`
              : IsUnion<Objects<I>> extends true
                ? `${At<Path>}: fits none of the objects the schema takes`
                : FieldMisfit<J, Objects<I>, Path, [...Depth, 0]>
            : `${At<Path>}: can't be ${Kind<J>}`;

type NameOf<Segment extends string> = Segment extends
  `:${infer Name}` | `*${infer Name}`
  ? Name
  : never;

type Names<Path extends string> = Path extends `${infer Segment}/${infer Rest}`
  ? NameOf<Segment> | Names<Rest>
  : NameOf<Path>;

type NoOptions = object;

type Objects<I> = Exclude<Extract<I, object>, readonly unknown[]>;

type ReplyMismatch<Responses, S, B> = B extends unknown
  ? [FitsSome<Responses, S, B>] extends [never]
    ? BodyMismatch<Responses, S, B>
    : never
  : never;

type ResponsesOf<O> = O extends {
  readonly responses: infer R;
}
  ? R
  : object;

type ReturnMismatch<Responses, X> = X extends
  undefined | typeof respondsItself | HttpError
  ? never
  : X extends Reply<infer S, infer B>
    ? number extends S
      ? never
      : ReplyMismatch<Responses, S extends number ? S : 200, B>
    : BodyMismatch<Responses, 200, X>;

export type RouteHandler<
  Prefix extends string,
  Path extends string,
  O extends RouteInputSchemas,
  R,
> = HandlerLike<
  {
    readonly params: RouteParams<Prefix, Path>;
    readonly input: InputOf<O>;
  },
  R
> &
  CheckReturn<O, NoInfer<R>>;

export type RouteParams<
  Prefix extends string,
  Path extends string,
> = string extends Prefix | Path ? Params : PathParams<JoinPath<Prefix, Path>>;

type SchemaInput<S> = S extends {
  readonly '~standard': {
    readonly types?: infer T;
  };
}
  ? NonNullable<T> extends {
      readonly input: infer I;
    }
    ? I
    : unknown
  : unknown;

export interface SchemaIssue {
  readonly message: string;
  readonly path?:
    | readonly (
        | PropertyKey
        | {
            readonly key: PropertyKey;
          }
      )[]
    | undefined;
}

type SchemaMismatch<Status, Json, Schema> = [Schema] extends [never]
  ? never
  : unknown extends SchemaInput<Schema>
    ? never
    : Fits<Json, SchemaInput<Schema>> extends true
      ? never
      : {
          readonly status: Status;
          readonly problem: BodyProblem<Json, SchemaInput<Schema>>;
        };

export type SchemaOutput<S> =
  S extends StandardSchema<infer T>
    ? T
    : S extends (value: never) => infer R
      ? Awaited<R>
      : never;

export type SchemaResult<T> =
  | {
      readonly value: T;
      readonly issues?: undefined;
    }
  | {
      readonly issues: readonly SchemaIssue[];
    };

type Simplify<T> = {
  [K in keyof T]: T[K];
} & {};

type SuccessOf<Responses> = {
  [K in keyof Responses]: Text<K> extends `2${string}` ? Text<K> : never;
}[keyof Responses];

type Text<Status> = `${Status & (string | number)}`;

type TrimSlashes<Text extends string> = Text extends `${infer Head}/`
  ? TrimSlashes<Head>
  : Text;

type Unchecked =
  | ArrayBufferLike
  | ArrayBufferView
  | Blob
  | {
      readonly pipe: Fn;
    }
  | {
      readonly getReader: Fn;
    };

type UndocumentedSuccess<Responses, Status> =
  IsOtherSuccess<Responses, Status> extends true
    ? {
        readonly status: Status;
        readonly problem: `the route documents ${SuccessOf<Responses>}, not ${Text<Status>}: return reply(${SuccessOf<Responses>}${SuccessOf<Responses> extends '204' | '205' ? '' : ', body'})`;
      }
    : never;
```
