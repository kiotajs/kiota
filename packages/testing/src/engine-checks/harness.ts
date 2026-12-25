import {
  Application,
  type ApplicationAddress,
  type ApplicationOptions,
  type HttpEngine,
  type HttpMethod,
} from '@kiotajs/core';
import type { HttpExchange } from '@kiotajs/core/engine';
import { TestEngine } from '../engine.js';

/** A request a check sends. */
export interface EngineCheckRequest {
  readonly method: HttpMethod;
  /** The path, with a query string if any, such as `/items/7?page=2`. */
  readonly path: string;
  /** The request headers, by name. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as a JSON body. */
  readonly json?: unknown;
  /** Sent as the body as it is, in place of `json`, with `headers` saying what it is. */
  readonly body?: string | Uint8Array;
  /**
   * Aborting it acts as a client that goes away: close the connection (as
   * `fetch` does), and reject or resolve as you like.
   */
  readonly signal?: AbortSignal;
}

/** A response as a check reads it. */
export interface EngineCheckResponse {
  readonly status: number;
  readonly headers: Headers;
  /** The body: parsed when it is JSON, text otherwise; `undefined` or `''` when empty. */
  readonly body: unknown;
}

/** How the checks make and reach the engine under test. */
export interface EngineHarness<Req, Res> {
  /** A new, unstarted engine. Each check makes its own. */
  create(): HttpEngine<Req, Res>;
  /**
   * Send `request` to the started engine. Leave it out to use `fetch`
   * against the address `start` resolved to (or `TestEngine.call` for a
   * `TestEngine`). Reject when the request can't be answered, such as when
   * the engine has stopped.
   */
  readonly send?: (
    engine: HttpEngine<Req, Res>,
    address: ApplicationAddress,
    request: EngineCheckRequest,
  ) => Promise<EngineCheckResponse>;
}

/** One behaviour an engine must have: `run` throws when it hasn't. */
export interface EngineCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}

/** The exchange the engine handed the app for a response object, to read its state as the app does. */
type ExchangeOf<Req, Res> = (
  response: Res,
) => HttpExchange<Req, Res> | undefined;

/** An application on an engine of its own, for one check. */
export interface Started<Req, Res> {
  readonly app: Application<HttpEngine<Req, Res>>;
  readonly request: (
    request: EngineCheckRequest,
  ) => Promise<EngineCheckResponse>;
}

export function check(name: string, run: () => Promise<void>): EngineCheck {
  return { name, run };
}

/** What the checks run with: `harness`, and apps on its engines. */
export class Bench<Req, Res> {
  readonly #harness: EngineHarness<Req, Res>;

  constructor(harness: EngineHarness<Req, Res>) {
    this.#harness = harness;
  }

  create(): HttpEngine<Req, Res> {
    return this.#harness.create();
  }

  /** Start an app on a new engine. The check stops it. */
  async start(
    setup: (
      app: Application<HttpEngine<Req, Res>>,
      exchangeOf: ExchangeOf<Req, Res>,
    ) => void,
    options: ApplicationOptions = {},
  ): Promise<Started<Req, Res>> {
    const engine = this.create();
    const exchangeOf = watch(engine);
    const app = new Application(engine, { config: {}, ...options });
    setup(app, exchangeOf);
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    const send = this.#harness.send ?? defaultSend;
    return { app, request: (request) => send(engine, address, request) };
  }

  /** Start an app on a new engine, run `body`, then stop the app. */
  async withApp(
    setup: (
      app: Application<HttpEngine<Req, Res>>,
      exchangeOf: ExchangeOf<Req, Res>,
    ) => void,
    body: (request: Started<Req, Res>['request']) => Promise<void>,
    options?: ApplicationOptions,
  ): Promise<void> {
    const { app, request } = await this.start(setup, options);
    try {
      await body(request);
    } finally {
      await app.stop({ timeout: 1000 });
    }
  }
}

async function defaultSend<Req, Res>(
  engine: HttpEngine<Req, Res>,
  address: ApplicationAddress,
  request: EngineCheckRequest,
): Promise<EngineCheckResponse> {
  const headers = new Headers(request.headers);
  let { body } = request;
  if (request.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(request.json);
  }
  if (engine instanceof TestEngine) {
    const response = await engine.call(request.method, request.path, {
      headers,
      ...(body === undefined ? {} : { rawBody: body }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
    return {
      status: response.status,
      headers: new Headers(
        Object.entries(response.headers).flatMap(([name, value]) =>
          [value].flat().map((one): [string, string] => [name, one]),
        ),
      ),
      body:
        response.body instanceof Uint8Array
          ? new TextDecoder().decode(response.body)
          : response.body,
    };
  }
  const response = await fetch(`${address.url}${request.path}`, {
    method: request.method,
    headers,
    body: body === undefined ? null : new Uint8Array(Buffer.from(body)),
    signal: request.signal ?? null,
  });
  const text = await response.text();
  const type = response.headers.get('content-type') ?? '';
  return {
    status: response.status,
    headers: response.headers,
    body:
      /\bjson\b/.test(type) && text !== ''
        ? (JSON.parse(text) as unknown)
        : text,
  };
}

/** Follow the exchanges `engine` hands its app, by their response object. */
function watch<Req, Res>(engine: HttpEngine<Req, Res>): ExchangeOf<Req, Res> {
  const exchanges = new Map<Res, HttpExchange<Req, Res>>();
  const start = engine.start.bind(engine);
  engine.start = (app, options) =>
    start(
      {
        match: (method, url) => app.match(method, url),
        handle: (exchange) => {
          exchanges.set(exchange.response, exchange);
          return app.handle(exchange);
        },
        handleUnmatched: (exchange, error) =>
          app.handleUnmatched(exchange, error),
        fail: (exchange, error) => app.fail(exchange, error),
      },
      options,
    );
  return (response) => exchanges.get(response);
}

/** The media type of Problem Details. */
export const PROBLEM = 'application/problem+json';

/** The type a response says its body has, without parameters. */
export function mediaType(response: EngineCheckResponse): string | undefined {
  return response.headers.get('content-type')?.split(';')[0];
}

export function isEmpty(body: unknown): boolean {
  return body === undefined || body === '';
}
