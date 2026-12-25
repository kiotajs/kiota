import type { Scope } from '../../di/index.js';
import type {
  EngineExchange,
  HttpEngine,
  RequestOf,
  ResponseOf,
} from '../../engine/contract.js';
import type { Params } from '../../http/params.js';
import { ApplicationError } from '../../errors.js';
import { CallHeaders } from './headers.js';
import type { ResponseHeaders } from '../../http/reply.js';
import {
  RequestLog,
  RequestLogger,
  type LogFields,
  type Logger,
} from '../log.js';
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
 * One request as handlers and interceptors see it. Its `method`, `path`,
 * `params`, `query` and `headers` (from `RequestView`) read the request the
 * same way on every engine; `request` and `response` are the engine's own
 * objects, for the rest.
 *
 * `E` is the engine, which types `request` and `response`, such as
 * `Call<ExpressEngine>`; leave it out for code that works on any engine.
 * `P` types `params`: a function handler gets the parameters of its route's
 * path, such as `{ readonly id: string }` for `/users/:id`. `In` types
 * `input`: what the route's schemas checked, such as
 * `{ readonly body: NewUser }`.
 */
export type Call<
  E extends HttpEngine = HttpEngine,
  P extends object = Params,
  In extends CallInput = CallInput,
> = CallOf<RequestOf<E>, ResponseOf<E>, P, In>;

/**
 * `Call` by the engine's request and response types rather than the engine.
 * `Call<E>` is this type, so that an engine-neutral handler fits a class
 * engine's routes without a lint rule taking it for a fake instance of the
 * engine class.
 */
export interface CallOf<
  Req = unknown,
  Res = unknown,
  P extends object = Params,
  In extends CallInput = CallInput,
> extends Omit<RequestView, 'params'> {
  /**
   * The route's path parameters as strings, such as `{ id: '7' }` for
   * `/users/:id`; empty when no route matched. A route's `params` schema
   * doesn't change them: its output is `input.params`.
   */
  readonly params: P;
  /**
   * What the route's input schemas (`body`, `query`, `params` in its
   * options) returned, checked before the handler ran, such as
   * `{ body: { name: 'Ada' } }`. Empty in interceptors, which run before
   * the checks, and for a route that declares none.
   */
  readonly input: In;
  /** The engine's request object. */
  readonly request: Req;
  /** The engine's response object. */
  readonly response: Res;
  /**
   * The request's scope: resolve services from it. It holds the request and
   * response under the engine's keys, and is disposed once the response is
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
   * the engine doesn't have the bytes, such as on Express when middleware
   * of your own parsed the body without `keepRawBody`.
   */
  readRawBody(this: void): Promise<Uint8Array>;
  /**
   * Aborts when the client goes away before the response is complete, such
   * as a closed browser tab or a client timeout, or when `stop` ends the
   * request: pass it to slow work, such as `fetch(url, { signal })` or a
   * database query that takes one, so the work stops with the request. Its
   * `reason` is a `DOMException` named `AbortError`. An error that is that
   * reason, as `fetch` and `signal.throwIfAborted()` reject with, ends the
   * request quietly: nobody is there to answer, so it isn't logged as a
   * failure or left to the engine. It never aborts on an engine that
   * can't tell (see `EngineExchange.signal`).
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
   * itself through `call.response`, or when an error is left to the
   * engine.
   */
  setHeader(this: void, name: string, value: string): void;
  /**
   * Send the header `name` once more with this request's response, beside
   * the values it has from `setHeader`, earlier calls, the handler's
   * `reply` or `call.response`: for headers that may repeat, such as
   * `appendHeader('set-cookie', 'theme=dark')`, `vary` or `link`. Otherwise
   * as `setHeader`.
   */
  appendHeader(this: void, name: string, value: string): void;
  /**
   * The request's logger: the app's (`app.log`), with the fields added by
   * `addLogFields` on every line. kiota writes its own lines about the
   * request here too, such as its trace lines and a failure answered with
   * a `5xx`. Scoped services get the same logger under `RequestLog`.
   */
  readonly log: Logger;
  /**
   * Put `fields` on every later line of `log`, such as
   * `{ requestId: 'abc' }`, replacing fields of the same name. Through the
   * logger's `child` when it has one (pino's), otherwise as the last data
   * of each call.
   */
  addLogFields(this: void, fields: LogFields): void;
}

/**
 * What a call reads of its request: the part of an `EngineExchange` that
 * `createCall` uses. A test tool can give one without an engine.
 */
export type CallSource<Req = unknown, Res = unknown> = Pick<
  EngineExchange<Req, Res>,
  'request' | 'response' | 'readRequest' | 'readBody' | 'readRawBody' | 'signal'
>;

/** Options for `createCall`. */
export interface CreateCallOptions<In extends CallInput = CallInput> {
  /**
   * The request's scope: `createCall` adds the call's logger to it under
   * `RequestLog`, as the app does.
   */
  readonly scope: Scope;
  /** The logger `call.log` writes through, with the fields `addLogFields` adds. */
  readonly log: Logger;
  /** `call.input`: what the route's input schemas returned. Defaults to none. */
  readonly input?: In;
}

/** A call made by `createCall`, with what it set for the response. */
export interface EngineCall<C> {
  /** The call, as handlers and interceptors get it. */
  readonly call: C;
  /** The headers `call.setHeader` and `call.appendHeader` gave so far, by name as last given. */
  headers(): ResponseHeaders;
}

/** What a call's getters read its request through, and what they read so far. */
export interface CallState {
  readonly source: CallSource;
  view?: RequestView;
  /** Once read: the pipeline tells by it whether an error is the client leaving. */
  signal?: AbortSignal;
}

/** What `call.input` holds before the route's schemas are checked. */
export const NO_INPUT: CallInput = Object.freeze({});

/**
 * The call for one request, built the way the app builds it: it asks
 * `source` about the request only when read, checks `readBody`'s schema
 * as a request's body is checked (an invalid one throws the same
 * `HttpError` 400), and refuses the headers `setHeader` refuses. For
 * engines and test tools that hand calls to handlers themselves, such as
 * `testCall` in `@kiotajs/testing`.
 */
export function createCall<
  Req = unknown,
  Res = unknown,
  P extends object = Readonly<Record<string, string>>,
  In extends CallInput = CallInput,
>(
  source: CallSource<Req, Res>,
  options: CreateCallOptions<In>,
): EngineCall<CallOf<Req, Res, P, In>> {
  const log = new RequestLogger(options.log);
  options.scope.value(RequestLog, log);
  const made = makeCall(
    source,
    options.scope,
    log,
    options.input === undefined
      ? NO_INPUT
      : Object.freeze({ ...options.input }),
  );
  return {
    call: made.call as CallOf<Req, Res, P, In>,
    headers: () => made.headers.toHeaders(),
  };
}

/** The call for one request, with the state the pipeline reads back. */
export function makeCall<Req, Res>(
  source: CallSource<Req, Res>,
  scope: Scope,
  log: RequestLogger,
  input: CallInput = NO_INPUT,
): {
  readonly call: CallOf<Req, Res>;
  readonly headers: CallHeaders;
  readonly state: CallState;
} {
  const headers = new CallHeaders();
  const state: CallState = { source };
  let body: Promise<unknown> | undefined;
  let raw: Promise<Uint8Array> | undefined;
  const call: Omit<CallOf<Req, Res>, Getter> = {
    request: source.request,
    response: source.response,
    scope,
    log,
    input,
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
      return validate(await body, schema, 'The request body is invalid.', []);
    },
    readRawBody: () => (raw ??= readRawBody(source)),
  };
  Object.defineProperty(call, STATE, { value: state });
  for (const [name, getter] of GETTERS) {
    Object.defineProperty(call, name, getter);
  }
  return { call: call as CallOf<Req, Res>, headers, state };
}

/** Where a call keeps its `CallState`, for its getters. */
const STATE = Symbol('kiota.callState');

type Getter = 'method' | 'path' | 'params' | 'query' | 'headers' | 'signal';

/**
 * The members of a call that are only read from the request when asked for.
 * They are the call's own, so that `{ ...call }` has them, but every call
 * shares these getters. Written in the object literal, each call would have
 * getters of its own, and with them a hidden class of its own, which V8 keeps
 * (and the whole request with it) until its next full garbage collection.
 */
const GETTERS = Object.entries({
  method: getter((state) => viewOf(state).method),
  path: getter((state) => viewOf(state).path),
  params: getter((state) => viewOf(state).params),
  query: getter((state) => viewOf(state).query),
  headers: getter((state) => viewOf(state).headers),
  signal: getter(
    (state) =>
      (state.signal ??=
        state.source.signal?.() ?? new AbortController().signal),
  ),
} satisfies Record<Getter, PropertyDescriptor>);

function getter(read: (state: CallState) => unknown): PropertyDescriptor {
  return {
    get(this: { readonly [STATE]: CallState }) {
      return read(this[STATE]);
    },
    enumerable: true,
    configurable: true,
  };
}

function viewOf(state: CallState): RequestView {
  return (state.view ??= state.source.readRequest());
}

/** `call.readRawBody`: the engine's bytes, or an `ApplicationError` when it kept none. */
async function readRawBody<Req, Res>(
  source: CallSource<Req, Res>,
): Promise<Uint8Array> {
  const bytes = await source.readRawBody?.();
  if (bytes === undefined) {
    throw new ApplicationError(
      source.readRawBody === undefined
        ? 'call.readRawBody: this engine gives no raw request bodies.'
        : "call.readRawBody: the engine didn't keep this request's body bytes (see its docs on raw bodies).",
    );
  }
  return bytes;
}
