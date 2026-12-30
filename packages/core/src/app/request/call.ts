import { types } from 'node:util';
import { Token, type Scope } from '../../di/index.js';
import type { Client } from '../../http/client.js';
import type { Params } from '../../http/params.js';
import { CallHeaders } from './headers.js';
import type { RouteInfo } from './contract.js';
import type { CallSource } from './source.js';
import type { RequestLogger, LogFields, Logger } from '../log.js';
import type { RequestView } from '../../http/request.js';
import { validate, type Schema } from '../../http/schema.js';

/**
 * The checked input of a request, as `call.input` holds it: `body`,
 * `query` and `params`, each as its route's schema returned it. A handler
 * gets the members its route declares schemas for, such as
 * `{ readonly body: NewUser }`; interceptors run before the checks, so
 * theirs is empty.
 */
export interface CallInput {
  readonly body?: unknown;
  readonly query?: unknown;
  readonly params?: unknown;
}

/**
 * The members of a call that differ from route to route, which `Call` and
 * `Handler` take by name: `Call<{ params: { id: string } }>` has an `id` in
 * its `params`, and `Call<{ input: { body: NewUser } }>` a checked body.
 */
export interface CallFields {
  /** `call.params`: the parameters in the route's path. */
  readonly params?: object;
  /** `call.input`: what the route's schemas returned. */
  readonly input?: CallInput;
}

/**
 * One request as handlers and interceptors see it, the same on every
 * engine. Its `method`, `path`, `params`, `query` and `headers` (from
 * `RequestView`) read the request.
 *
 * A route types the call of a function handler from its path and its
 * schemas. A handler class says itself which members it needs, as `T` (see
 * `CallFields`), and only fits a route that has them.
 */
export interface Call<T extends CallFields = CallFields> extends Omit<
  RequestView,
  'params'
> {
  /**
   * The route's path parameters as strings, such as `{ id: '7' }` for
   * `/users/:id`; empty when no route matched. A route's `params` schema
   * doesn't change them: its output is `input.params`.
   */
  readonly params: T extends { readonly params: infer P } ? P : Params;
  /**
   * What the route's input schemas (`body`, `query`, `params` in its
   * options) returned, checked before the handler ran, such as
   * `{ body: { name: 'Ada' } }`. Empty in interceptors, which run before
   * the checks, and for a route that declares none.
   */
  readonly input: T extends { readonly input: infer In } ? In : CallInput;
  /**
   * The route that answers the request, as `app.routes()` lists it, such as
   * to label a metric with its `path` (`/users/:id`) or to read its `docs`.
   * `undefined` when none does, as for a `404`.
   */
  readonly route: RouteInfo | undefined;
  /**
   * The request's scope: resolve services from it. It holds this call under
   * `CallKey`, and the engine's own request and response under the engine's
   * keys, such as `ExpressRequestKey`. It is disposed once the response is
   * sent.
   */
  readonly scope: Scope;
  /**
   * Read the request body (once, through the engine) and check it against
   * `schema`: a Standard Schema (Zod, Valibot, ArkType...) or a function
   * that returns the typed body and throws when it is invalid. An invalid
   * body answers `400` with Problem Details listing each problem under
   * `errors`. A route that declares a `body` schema has it checked already,
   * as `input.body`. Like the other methods here, it needs no `this`, so
   * `({ readBody }) => ...` works.
   */
  readBody<T>(this: void, schema: Schema<T>): Promise<T>;
  /**
   * The request body's bytes exactly as they arrived, such as to check a
   * webhook's signature, which covers them and not the parsed value: an
   * empty array when there is no body. It works whether or not the body
   * was read and checked too. It rejects with an `ApplicationError` when
   * the bytes are gone, such as on Express when middleware of your own
   * parsed the body without `keepRawBody`.
   */
  readRawBody(this: void): Promise<Uint8Array>;
  /**
   * Who sent the request: its `address`, and the `protocol` and `host` it
   * used. Behind a proxy, name it in the app's `trustProxy` option;
   * otherwise this is the proxy.
   */
  readonly client: Client;
  /**
   * Aborts when the client goes away before the response is complete, such
   * as a closed browser tab or a client timeout, or when `stop` ends the
   * request: pass it to slow work, such as `fetch(url, { signal })` or a
   * database query that takes one, so the work stops with the request. Its
   * `reason` is a `DOMException` named `AbortError`. An error that is that
   * reason, as `fetch` and `signal.throwIfAborted()` reject with, ends the
   * request quietly: nobody is there to answer, so it isn't logged as a
   * failure.
   */
  readonly signal: AbortSignal;
  /**
   * Send the header `name` with this request's response, whatever answers
   * it: the handler's value or `reply`, an exception handler, an
   * `HttpError`'s Problem Details or the 404, such as for an interceptor
   * that sends a request id or CORS headers on every response. Setting a
   * name again replaces its value (names ignore case). A header the
   * response itself sets, such as a `reply`'s `headers` or Problem
   * Details' `content-type`, wins. Not sent when the handler responds
   * itself through the engine's response, or when an error is left to the
   * engine.
   */
  setHeader(this: void, name: string, value: string): void;
  /**
   * Send the header `name` once more with this request's response, beside
   * the values it has from `setHeader`, earlier calls, the handler's
   * `reply` or the engine's response: for headers that may repeat, such as
   * `appendHeader('set-cookie', 'theme=dark')`, `vary` or `link`. Otherwise
   * as `setHeader`.
   */
  appendHeader(this: void, name: string, value: string): void;
  /**
   * The request's logger: the app's (`app.log`), with the fields added by
   * `addLogFields` on every line. kiota writes its own lines about the
   * request here too, such as its trace lines and a failure answered with
   * a `5xx`. Scoped services get the same logger under `RequestLoggerKey`.
   */
  readonly log: Logger;
  /**
   * Put `fields` on every later line of `log`, such as `{ requestId: 'abc' }`,
   * replacing fields of the same name. Through the logger's `child` when it has
   * one (pino's), otherwise merged into each line's own fields, which win.
   */
  addLogFields(this: void, fields: LogFields): void;
}

/**
 * The key of the current call in each request's scope, for a scoped service
 * that reads the request, on any engine. It is the call the request started
 * with, so its `input` is empty.
 */
export const CallKey: Token<Call> = new Token<Call>('kiota.Call');

/** What `call.input` holds before the route's schemas are checked. */
const NO_INPUT: CallInput = Object.freeze({});

/** The members of a call that aren't read from its source as they are. */
type Shared = Pick<
  Call,
  | 'route'
  | 'scope'
  | 'log'
  | 'setHeader'
  | 'appendHeader'
  | 'addLogFields'
  | 'readBody'
  | 'readRawBody'
> & { readonly [GIVEN]?: CallHeaders | undefined };

/**
 * The call for one request, with the headers it gives the response. It asks
 * `source` about the query, the headers, the client, the signal and the body
 * only when they are read.
 */
export function makeCall(
  source: CallSource,
  scope: Scope,
  log: RequestLogger,
  route: RouteInfo | undefined,
  input: CallInput = NO_INPUT,
): { readonly call: Call; readonly headers: CallHeaders } {
  const headers = new CallHeaders();
  let body: Promise<unknown> | undefined;
  let raw: Promise<Uint8Array> | undefined;
  const shared: Shared = {
    [GIVEN]: headers,
    route,
    scope,
    log,
    setHeader: (name: string, value: string) => {
      headers.set(name, value);
    },
    appendHeader: (name: string, value: string) => {
      headers.append(name, value);
    },
    addLogFields: (fields) => {
      log.add(fields);
    },
    readBody: async <T>(schema: Schema<T>): Promise<T> => {
      body ??= Promise.resolve(source.readBody());
      return validate(await body, schema, 'The request body is invalid.');
    },
    readRawBody: () => (raw ??= Promise.resolve(source.readRawBody())),
  };
  return { call: new RequestCall(source, source, shared, input), headers };
}

/**
 * `call` with `input`, and with every other member as it is: getters, what an
 * interceptor put on it, and what a wrapper inherits.
 */
export function withInput(call: Call, input: CallInput): Call {
  if (types.isProxy(call)) return throughProxy(call, input);
  if (isAsMade(call)) return new RequestCall(call[SOURCE], call, call, input);
  return Object.create(Object.getPrototypeOf(call) as object, {
    ...Object.getOwnPropertyDescriptors(call),
    input: { value: input, enumerable: true },
  }) as Call;
}

/**
 * `call`, a proxy, with `input`. Its traps don't show on its members, so each
 * goes through it: those with a getter, such as `headers`, when they are used.
 */
function throughProxy(call: Call, input: CallInput): Call {
  const members: PropertyDescriptorMap = {};
  for (const name of Reflect.ownKeys(call)) {
    const member = Reflect.getOwnPropertyDescriptor(call, name);
    if (member !== undefined) members[name] = through(call, name, member);
  }
  members.input = { value: input, enumerable: true };
  // What it has that isn't a member of its own is inherited.
  return Object.create(call, members) as Call;
}

/** `member`, which the proxy `call` has as `name`, as it is through the proxy. */
function through(
  call: Call,
  name: string | symbol,
  member: PropertyDescriptor,
): PropertyDescriptor {
  const proxy = call as unknown as Record<string | symbol, unknown>;
  if (!('value' in member)) {
    return {
      ...member,
      get: () => proxy[name],
      set: (value: unknown) => {
        proxy[name] = value;
      },
    };
  }
  // A proxy can't give another value for a member that can't change: reading
  // one it hides or wraps, as it may `SOURCE`, throws.
  if (!member.writable && !member.configurable) return member;
  return { ...member, value: proxy[name] };
}

/**
 * Whether `call` has the members it was made with and no others, as nearly
 * every one has. Copying it is then several times faster.
 */
function isAsMade(call: Call): call is RequestCall {
  return (
    Object.getPrototypeOf(call) === RequestCall.prototype &&
    Reflect.ownKeys(call).length === MEMBERS &&
    hasGetter(call, 'query', QUERY) &&
    hasGetter(call, 'headers', HEADERS) &&
    hasGetter(call, 'client', CLIENT) &&
    hasGetter(call, 'signal', SIGNAL)
  );
}

function hasGetter(
  call: Call,
  name: keyof Call,
  getter: PropertyDescriptor,
): boolean {
  return Object.getOwnPropertyDescriptor(call, name)?.get === getter.get;
}

/**
 * Where a call keeps its `CallSource`, for its getters. Not a private field:
 * an interceptor may pass on a `Proxy` of a call, or an object that inherits
 * from one, which have none.
 */
const SOURCE = Symbol('kiota.callSource');

/**
 * Where a call keeps the headers `setHeader` and `appendHeader` gave: a
 * member like any other, so that `{ ...call }` has it too.
 */
const GIVEN = Symbol('kiota.callHeaders');

/** The value `call.setHeader` gave the header `name`, in lower case, if it did. */
export function givenHeader(call: Call, name: string): string | undefined {
  return (call as Partial<RequestCall>)[GIVEN]?.get(name);
}

/*
 * The members that are only read from the request when asked for. Every call
 * shares these getters: with getters of its own, as an object literal would
 * give it, each would have a hidden class of its own too, which V8 keeps (and
 * the whole request with it) until its next full garbage collection.
 */
const QUERY = getter((source) => source.query);
const HEADERS = getter((source) => source.headers);
const CLIENT = getter((source) => source.client);
const SIGNAL = getter((source) => source.signal);

function getter(read: (source: CallSource) => unknown): PropertyDescriptor {
  return {
    get(this: { readonly [SOURCE]: CallSource }) {
      return read(this[SOURCE]);
    },
    enumerable: true,
    configurable: true,
  };
}

/**
 * A call as the application makes it. Every member is its own, those read
 * later included, so that `{ ...call }` has them.
 */
class RequestCall implements Call {
  declare readonly [SOURCE]: CallSource;
  readonly [GIVEN]?: CallHeaders | undefined;
  readonly method: string;
  readonly path: string;
  readonly params: Params;
  readonly input: CallInput;
  readonly route: RouteInfo | undefined;
  readonly scope: Scope;
  readonly log: Logger;
  readonly setHeader: Call['setHeader'];
  readonly appendHeader: Call['appendHeader'];
  readonly addLogFields: Call['addLogFields'];
  readonly readBody: Call['readBody'];
  readonly readRawBody: Call['readRawBody'];
  declare readonly query: URLSearchParams;
  declare readonly headers: Headers;
  declare readonly client: Client;
  declare readonly signal: AbortSignal;

  constructor(
    source: CallSource,
    request: Pick<Call, 'method' | 'path' | 'params'>,
    shared: Shared,
    input: CallInput,
  ) {
    this[GIVEN] = shared[GIVEN];
    this.method = request.method;
    this.path = request.path;
    this.params = request.params;
    this.input = input;
    this.route = shared.route;
    this.scope = shared.scope;
    this.log = shared.log;
    this.setHeader = shared.setHeader;
    this.appendHeader = shared.appendHeader;
    this.addLogFields = shared.addLogFields;
    this.readBody = shared.readBody;
    this.readRawBody = shared.readRawBody;
    Object.defineProperty(this, SOURCE, { value: source });
    Object.defineProperty(this, 'query', QUERY);
    Object.defineProperty(this, 'headers', HEADERS);
    Object.defineProperty(this, 'client', CLIENT);
    Object.defineProperty(this, 'signal', SIGNAL);
  }
}

/** How many members a call is made with, `SOURCE` included. */
const MEMBERS = Reflect.ownKeys(
  new RequestCall({} as CallSource, {} as Call, {} as Call, NO_INPUT),
).length;
