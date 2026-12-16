import {
  Application,
  HttpError,
  reply,
  type EngineAddress,
  type HttpEngine,
  type HttpMethod,
  type ResponseInfo,
} from '@kiotajs/core';
import type { EngineExchange } from '@kiotajs/core/engine';
import { TestEngine } from './engine.js';

/** A request a conformance check sends. */
export interface ConformanceRequest {
  readonly method: HttpMethod;
  /** The path, with a query string if any, such as `/items/7?page=2`. */
  readonly path: string;
  /** The request headers, by name. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as a JSON body. */
  readonly json?: unknown;
  /**
   * Aborting it acts as a client that goes away: close the connection (as
   * `fetch` does), and reject or resolve as you like.
   */
  readonly signal?: AbortSignal;
}

/** A response as a conformance check reads it. */
export interface ConformanceResponse {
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
    address: EngineAddress,
    request: ConformanceRequest,
  ) => Promise<ConformanceResponse>;
}

/** One behaviour an engine must have: `run` throws when it hasn't. */
export interface EngineCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}

/**
 * The behaviours every `HttpEngine` must have, as checks to run with your
 * test runner: routing and fallback, the request in web-standard types,
 * bodies, replies, the response's state for hooks (`headersSent`,
 * `statusCode`, `finished`), `call.signal`, errors the app leaves to the engine, and
 * stopping (waiting for requests, `timeout`). Each check starts an
 * application on a fresh engine and stops it.
 *
 * @example
 * describe('MyEngine', () => {
 *   for (const check of engineChecks({ create: () => new MyEngine() })) {
 *     it(check.name, check.run);
 *   }
 * });
 */
export function engineChecks<Req, Res>(
  harness: EngineHarness<Req, Res>,
): readonly EngineCheck[] {
  const send = harness.send ?? defaultSend;

  /**
   * Start an app on a new engine, run `body`, then stop the app. `setup`
   * gets `exchangeOf`, the exchange the engine handed the app for a
   * response object, to read its state as the app does.
   */
  const withApp = async (
    setup: (
      app: Application<HttpEngine<Req, Res>>,
      exchangeOf: (response: Res) => EngineExchange<Req, Res> | undefined,
    ) => void,
    body: (
      request: (r: ConformanceRequest) => Promise<ConformanceResponse>,
      app: Application<HttpEngine<Req, Res>>,
    ) => Promise<void>,
  ): Promise<void> => {
    const engine = harness.create();
    const exchangeOf = watch(engine);
    const app = new Application(engine, { config: {} });
    setup(app, exchangeOf);
    const address = await app.start({ host: '127.0.0.1', port: 0 });
    try {
      await body((request) => send(engine, address, request), app);
    } finally {
      await app.stop({ timeout: 1000 });
    }
  };

  const check = (name: string, run: () => Promise<void>): EngineCheck => ({
    name,
    run,
  });

  return [
    check('routes by method and path, with path parameters', () =>
      withApp(
        (app) =>
          app
            .get('/items/:id', ({ params }) => ({ get: params.id }))
            .post('/items/:id', ({ params }) => ({ post: params.id })),
        async (request) => {
          const got = await request({ method: 'GET', path: '/items/7' });
          equal(got.status, 200, 'GET status');
          deepEqual(got.body, { get: '7' }, 'GET body');
          const posted = await request({ method: 'POST', path: '/items/8' });
          deepEqual(posted.body, { post: '8' }, 'POST body');
        },
      ),
    ),

    check('ignores one trailing slash, on the route and the request', () =>
      withApp(
        (app) =>
          app
            .get('/declared/', () => ({ route: 'declared' }))
            .get('/plain', () => ({ route: 'plain' })),
        async (request) => {
          for (const path of ['/declared', '/declared/']) {
            const response = await request({ method: 'GET', path });
            equal(response.status, 200, `${path} status`);
            deepEqual(response.body, { route: 'declared' }, `${path} body`);
          }
          const plain = await request({ method: 'GET', path: '/plain/' });
          equal(plain.status, 200, '/plain/ status');
          deepEqual(plain.body, { route: 'plain' }, '/plain/ body');
        },
      ),
    ),

    check('reports the request in web-standard types', () =>
      withApp(
        (app) =>
          app.get(
            '/view/:name',
            ({ method, path, params, query, headers }) => ({
              method,
              path,
              params,
              page: query.get('page'),
              header: headers.get('X-Conformance'),
              isQuery: query instanceof URLSearchParams,
              isHeaders: headers instanceof Headers,
            }),
          ),
        async (request) => {
          const response = await request({
            method: 'GET',
            path: '/view/ada?page=2',
            headers: { 'x-conformance': 'yes' },
          });
          deepEqual(
            response.body,
            {
              method: 'GET',
              path: '/view/ada',
              params: { name: 'ada' },
              page: '2',
              header: 'yes',
              isQuery: true,
              isHeaders: true,
            },
            'the call',
          );
        },
      ),
    ),

    check('holds the request and response in the scope under its keys', () =>
      withApp(
        (app) =>
          app.get('/', ({ scope, request, response }) => ({
            request: scope.get(app.engine.request) === request,
            response: scope.get(app.engine.response) === response,
          })),
        async (request) => {
          const response = await request({ method: 'GET', path: '/' });
          deepEqual(
            response.body,
            { request: true, response: true },
            'scope values',
          );
        },
      ),
    ),

    check('reads a JSON body for call.readBody', () =>
      withApp(
        (app) =>
          app.post('/echo', ({ readBody }) =>
            readBody((body) => ({ echoed: body })),
          ),
        async (request) => {
          const response = await request({
            method: 'POST',
            path: '/echo',
            json: { name: 'Ada' },
          });
          deepEqual(response.body, { echoed: { name: 'Ada' } }, 'body');
        },
      ),
    ),

    check('sends a reply with its status, headers and body', () =>
      withApp(
        (app) =>
          app
            .post('/created', () =>
              reply(201, { id: 7 }, { 'x-conformance': 'yes' }),
            )
            .delete('/gone', () => reply(204)),
        async (request) => {
          const created = await request({ method: 'POST', path: '/created' });
          equal(created.status, 201, 'status');
          equal(created.headers.get('x-conformance'), 'yes', 'header');
          deepEqual(created.body, { id: 7 }, 'body');
          const gone = await request({ method: 'DELETE', path: '/gone' });
          equal(gone.status, 204, 'empty reply status');
          ok(gone.body === undefined || gone.body === '', 'empty body');
        },
      ),
    ),

    check(
      'runs the fallback for unmatched requests: a 404 Problem Details',
      () =>
        withApp(
          (app) => app.get('/known', () => 'known'),
          async (request) => {
            const missing = await request({ method: 'GET', path: '/unknown' });
            equal(missing.status, 404, 'status');
            deepEqual(
              missing.body,
              { type: 'about:blank', title: 'Not Found', status: 404 },
              'body',
            );
            const wrongMethod = await request({
              method: 'PUT',
              path: '/known',
            });
            ok(
              wrongMethod.status >= 400,
              'another method on a known path is not answered by its route',
            );
          },
        ),
    ),

    check('answers an HttpError with Problem Details', () =>
      withApp(
        (app) =>
          app.get('/teapot', () => {
            throw new HttpError(418, 'Short and stout');
          }),
        async (request) => {
          const response = await request({ method: 'GET', path: '/teapot' });
          equal(response.status, 418, 'status');
          equal(
            response.headers.get('content-type')?.split(';')[0],
            'application/problem+json',
            'content type',
          );
        },
      ),
    ),

    check('tells hooks the final status, once the response is sent', () => {
      const seen: { info?: ResponseInfo; headersSent?: boolean | undefined } =
        {};
      return withApp(
        (app, exchangeOf) =>
          app
            .get('/', () => reply(202, 'accepted'))
            .onResponse(({ response }, info) => {
              seen.info = info;
              seen.headersSent = exchangeOf(response)?.headersSent();
            }),
        async (request) => {
          const response = await request({ method: 'GET', path: '/' });
          equal(response.status, 202, 'status');
          await eventually(() => seen.info !== undefined);
          equal(seen.info?.status, 202, 'statusCode as the hook sees it');
          equal(seen.headersSent, true, 'headersSent once responded');
        },
      );
    }),

    check('reports headersSent as false before the response', () => {
      let before: boolean | undefined;
      return withApp(
        (app, exchangeOf) =>
          app.get('/', ({ response }) => {
            before = exchangeOf(response)?.headersSent();
            return 'ok';
          }),
        async (request) => {
          await request({ method: 'GET', path: '/' });
          equal(before, false, 'headersSent in the handler');
        },
      );
    }),

    check('reports errors the app leaves to it, without answering 2xx', () =>
      withApp(
        (app) =>
          app.get('/broken', () => {
            throw new Error('Conformance: an unanswered error (expected)');
          }),
        async (request) => {
          const response = await request({
            method: 'GET',
            path: '/broken',
          }).then(
            (r) => r,
            () => undefined,
          );
          // A server answers it (usually 500); an in-memory engine may reject.
          ok(
            response === undefined || response.status >= 500,
            'a 5xx or a rejection',
          );
        },
      ),
    ),

    check(
      'aborts call.signal when the client goes away, not after a response',
      async () => {
        const engine = harness.create();
        const exchangeOf = watch(engine);
        let entered: () => void = () => undefined;
        const inHandler = new Promise<void>((resolve) => {
          entered = resolve;
        });
        let completed: AbortSignal | undefined;
        let supported = false as boolean;
        let left: AbortSignal | undefined;
        const app = new Application(engine, { config: {} })
          .get('/quick', ({ signal, response }) => {
            completed = signal;
            supported = exchangeOf(response)?.signal !== undefined;
            return 'done';
          })
          .get('/hang', ({ signal }) => {
            left = signal;
            entered();
            return new Promise((resolve) => {
              signal.addEventListener('abort', () => {
                resolve('aborted');
              });
            });
          });
        const address = await app.start({ host: '127.0.0.1', port: 0 });
        try {
          const quick = await send(engine, address, {
            method: 'GET',
            path: '/quick',
          });
          equal(quick.status, 200, 'GET /quick status');
          // Optional: an engine without it has a call.signal that never aborts.
          if (!supported) return;
          await delay(20);
          equal(completed?.aborted, false, 'signal after a complete response');
          const client = new AbortController();
          const pending = send(engine, address, {
            method: 'GET',
            path: '/hang',
            signal: client.signal,
          }).catch(() => undefined);
          await inHandler;
          client.abort();
          await eventually(() => left?.aborted === true);
          equal(left?.aborted, true, 'signal once the client went away');
          equal(
            (left?.reason as { name?: unknown } | undefined)?.name,
            'AbortError',
            "the signal's reason",
          );
          await pending;
        } finally {
          await app.stop({ timeout: 1000 });
        }
      },
    ),

    check('waits for requests in flight when stopping', async () => {
      const engine = harness.create();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered: () => void = () => undefined;
      const inHandler = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const app = new Application(engine, { config: {} }).get(
        '/slow',
        async () => {
          entered();
          await gate;
          return 'done';
        },
      );
      const address = await app.start({ host: '127.0.0.1', port: 0 });
      const pending = send(engine, address, { method: 'GET', path: '/slow' });
      await inHandler;
      let stopped = false;
      const stopping = app.stop().then(() => {
        stopped = true;
      });
      await delay(20);
      equal(stopped, false, 'stop resolved before the request finished');
      release();
      const response = await pending;
      equal(response.status, 200, 'the request in flight still got its answer');
      await stopping;
      const after = await send(engine, address, {
        method: 'GET',
        path: '/slow',
      }).then(
        () => 'answered',
        () => 'refused',
      );
      equal(after, 'refused', 'a request after stop');
    }),

    check('closes requests still running after the stop timeout', async () => {
      const engine = harness.create();
      let entered: () => void = () => undefined;
      const inHandler = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const app = new Application(engine, { config: {} }).get('/hang', () => {
        entered();
        return new Promise(() => undefined);
      });
      const address = await app.start({ host: '127.0.0.1', port: 0 });
      // Settles once the engine ends the request: refused, cut or answered.
      const ended = send(engine, address, {
        method: 'GET',
        path: '/hang',
      }).then(
        () => 'ended',
        () => 'ended',
      );
      await inHandler;
      const stopped = await Promise.race([
        app.stop({ timeout: 50 }).then(() => 'stopped'),
        delay(2000).then(() => 'hung'),
      ]);
      equal(stopped, 'stopped', 'stop({ timeout: 50 })');
      const request = await Promise.race([
        ended,
        delay(1000).then(() => 'still open'),
      ]);
      equal(request, 'ended', 'the request still running after the timeout');
    }),
  ];
}

async function defaultSend<Req, Res>(
  engine: HttpEngine<Req, Res>,
  address: EngineAddress,
  request: ConformanceRequest,
): Promise<ConformanceResponse> {
  const headers = new Headers(request.headers);
  if (engine instanceof TestEngine) {
    const response = await engine.call(request.method, request.path, {
      headers,
      body: request.json,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
    return {
      status: response.status,
      headers: new Headers(response.headers),
      body: response.body,
    };
  }
  let body: string | undefined;
  if (request.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(request.json);
  }
  const response = await fetch(`${address.url}${request.path}`, {
    method: request.method,
    headers,
    body: body ?? null,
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

/** Thrown by an `EngineCheck` whose behaviour the engine doesn't have. */
export class ConformanceError extends Error {
  override readonly name = 'ConformanceError';
}

function ok(value: boolean, what: string): void {
  if (!value) throw new ConformanceError(`${what}: check failed.`);
}

function equal(actual: unknown, expected: unknown, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new ConformanceError(
      `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
    );
  }
}

function deepEqual(actual: unknown, expected: unknown, what: string): void {
  if (JSON.stringify(sorted(actual)) !== JSON.stringify(sorted(expected))) {
    throw new ConformanceError(
      `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
    );
  }
}

/** `value` with object keys sorted, so key order doesn't matter. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, sorted(item)]),
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait up to a second for `condition`: hooks may run just after the client has its response. */
async function eventually(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i++) await delay(10);
}

/**
 * Wrap `engine`'s `route` and `fallback`, so that the exchange of each
 * request can be found by its response object: what the function returned
 * does.
 */
function watch<Req, Res>(
  engine: HttpEngine<Req, Res>,
): (response: Res) => EngineExchange<Req, Res> | undefined {
  const exchanges = new Map<unknown, EngineExchange<Req, Res>>();
  const seen =
    (handle: (exchange: EngineExchange<Req, Res>) => Promise<void>) =>
    (exchange: EngineExchange<Req, Res>): Promise<void> => {
      exchanges.set(exchange.response, exchange);
      return handle(exchange);
    };
  const route = engine.route.bind(engine);
  const fallback = engine.fallback.bind(engine);
  engine.route = (given) => {
    route({ ...given, handle: seen((exchange) => given.handle(exchange)) });
  };
  engine.fallback = (handle) => {
    fallback(seen(handle));
  };
  return (response) => exchanges.get(response);
}
