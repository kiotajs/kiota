import type { Scope } from '../di/index.js';
import type { EngineExchange } from './engine.js';
import { ApplicationError } from './errors.js';
import { CallHeaders } from './headers.js';
import type { ResponseHeaders } from './http.js';
import { RequestLog, RequestLogger, type Logger } from './log.js';
import type { RequestView } from './request.js';
import { validate, type Schema } from './schema.js';
import type { CallInput, CallOf } from './types.js';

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

/** What the pipeline needs to know of a call it made: its signal, once read. */
export interface CallState {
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
  const state: CallState = {};
  let body: Promise<unknown> | undefined;
  let raw: Promise<Uint8Array> | undefined;
  let view: RequestView | undefined;
  const read = (): RequestView => (view ??= source.readRequest());
  const call: CallOf<Req, Res> = {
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
    get method() {
      return read().method;
    },
    get path() {
      return read().path;
    },
    get params() {
      return read().params;
    },
    get query() {
      return read().query;
    },
    get headers() {
      return read().headers;
    },
    get signal() {
      return (state.signal ??=
        source.signal?.() ?? new AbortController().signal);
    },
    readBody: async <T>(schema: Schema<T>): Promise<T> => {
      body ??= Promise.resolve(source.readBody());
      return validate(await body, schema, 'The request body is invalid.', []);
    },
    rawBody: () => (raw ??= readRawBody(source)),
  };
  return { call, headers, state };
}

/** `call.rawBody`: the engine's bytes, or an `ApplicationError` when it kept none. */
async function readRawBody<Req, Res>(
  source: CallSource<Req, Res>,
): Promise<Uint8Array> {
  const bytes = await source.readRawBody?.();
  if (bytes === undefined) {
    throw new ApplicationError(
      source.readRawBody === undefined
        ? 'call.rawBody: this engine gives no raw request bodies.'
        : "call.rawBody: the engine didn't keep this request's body bytes (see its docs on raw bodies).",
    );
  }
  return bytes;
}
