import { gzipSync } from 'node:zlib';
import {
  HttpError,
  reply,
  type ApplicationOptions,
  type ResponseInfo,
} from '@kiotajs/core';
import { deepEqual, delay, equal, eventually, gate, ok } from './assert.js';
import { check, type Bench, type EngineCheck } from './harness.js';

/** What the app reads of a request. */
export function requestChecks(bench: Bench): readonly EngineCheck[] {
  return [
    check('reports the request in web-standard types', () =>
      bench.withApp(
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

    check("gives the connection's client, and a trusted proxy's", async () => {
      const client = async (
        options: ApplicationOptions,
        headers: Readonly<Record<string, string>>,
      ): Promise<unknown> => {
        let seen: unknown;
        await bench.withApp(
          (app) =>
            app.get('/', ({ client: { address, protocol } }) => ({
              address,
              protocol,
            })),
          async (request) => {
            seen = (await request({ method: 'GET', path: '/', headers })).body;
          },
          options,
        );
        return seen;
      };
      const forwarded = {
        'x-forwarded-for': '198.51.100.1, 203.0.113.7',
        'x-forwarded-proto': 'https',
      };
      const local = { address: '127.0.0.1', protocol: 'http' };
      deepEqual(await client({}, forwarded), local, 'trusting nobody');
      const options = { trustProxy: ['loopback'] };
      deepEqual(await client(options, {}), local, 'no headers');
      deepEqual(
        await client(options, forwarded),
        { address: '203.0.113.7', protocol: 'https' },
        'trusting the proxy',
      );
    }),

    check('holds the request and response in the scope under its keys', () =>
      bench.withApp(
        (app, exchangeOf) =>
          app.get('/', (call) => {
            const { requestKey } = app.engine;
            // Found by the response the scope holds.
            const exchange = exchangeOf(call);
            return {
              request: call.scope.get(requestKey) === exchange?.request,
              response: exchange !== undefined,
            };
          }),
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
      bench.withApp(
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

    check('gives the handler the JSON values that were sent', () =>
      bench.withApp(
        (app) =>
          app.post('/echo', ({ readBody }) =>
            readBody((body) => {
              const { at, ...rest } = body as Record<string, unknown>;
              return { at: typeof at, rest: Object.keys(rest) };
            }),
          ),
        async (request) => {
          const response = await request({
            method: 'POST',
            path: '/echo',
            json: { at: new Date(0), unset: undefined },
          });
          deepEqual(response.body, { at: 'string', rest: [] }, 'body');
        },
      ),
    ),

    check('parses any JSON type, and answers 415 for another', () =>
      bench.withApp(
        (app) =>
          app.post('/echo', ({ readBody }) =>
            readBody((body) => ({ body: body ?? null })),
          ),
        async (request) => {
          for (const [type, status] of [
            ['application/json; charset=utf-8', 200],
            ['application/vnd.api+json', 200],
            ['text/plain', 415],
            ['application/jsonp', 415],
          ] as const) {
            const response = await request({
              method: 'POST',
              path: '/echo',
              headers: { 'content-type': type },
              body: '{"name":"Ada"}',
            });
            equal(response.status, status, `${type} status`);
            if (status === 200) {
              deepEqual(response.body, { body: { name: 'Ada' } }, type);
            }
          }
          const empty = await request({ method: 'POST', path: '/echo' });
          deepEqual(empty.body, { body: null }, 'no body');
        },
      ),
    ),

    check('has the app answer a malformed JSON body', () => {
      const seen: ResponseInfo[] = [];
      return bench.withApp(
        (app) =>
          app
            .intercept((call, next) => {
              call.setHeader('x-conformance', 'yes');
              return next.handle(call);
            })
            .post('/echo', ({ readBody }) => readBody((body) => body))
            .onResponse((_call, info) => seen.push(info)),
        async (request) => {
          const response = await request({ ...MALFORMED, path: '/echo' });
          equal(response.status, 400, 'status');
          deepEqual(
            response.body,
            {
              type: 'about:blank',
              title: 'Bad Request',
              status: 400,
              detail: 'The request body is not valid JSON.',
            },
            'body',
          );
          equal(response.headers.get('x-conformance'), 'yes', 'call.setHeader');
          await eventually(() => seen.length > 0);
          equal(seen[0]?.status, 400, 'status as the hook sees it');
          ok(seen[0]?.error instanceof HttpError, 'the error is an HttpError');
        },
      );
    }),

    check('leaves a body alone until the app reads it', () =>
      bench.withApp(
        (app) =>
          app
            .post(
              '/closed',
              { interceptors: [() => reply(401)] },
              ({ readBody }) => readBody((body) => body),
            )
            .post('/unread', () => ({ read: false })),
        async (request) => {
          for (const [path, status] of [
            ['/closed', 401],
            ['/unread', 200],
            ['/unknown', 404],
          ] as const) {
            const response = await request({ ...MALFORMED, path });
            equal(response.status, status, `${path} status`);
          }
        },
      ),
    ),

    check('gives the bytes of a body, before or after it is read', () =>
      bench.withApp(
        (app) =>
          app
            .post('/after', async ({ readBody, readRawBody }) => ({
              body: await readBody((body) => body),
              bytes: new TextDecoder().decode(await readRawBody()),
            }))
            .post('/before', async ({ readBody, readRawBody }) => ({
              bytes: new TextDecoder().decode(await readRawBody()),
              body: await readBody((body) => body),
            })),
        async (request) => {
          const text = '{ "name":  "Ada" }';
          for (const path of ['/after', '/before']) {
            const response = await request({
              method: 'POST',
              path,
              headers: { 'content-type': 'application/json' },
              body: text,
            });
            deepEqual(
              response.body,
              { body: { name: 'Ada' }, bytes: text },
              path,
            );
          }
        },
      ),
    ),

    check('reads a body in UTF-8 only, and not a compressed one', () =>
      bench.withApp(
        (app) => app.post('/echo', ({ readBody }) => readBody((body) => body)),
        async (request) => {
          const text = '{"name":"Zoë"}';
          const send = (
            body: string | Uint8Array,
            headers: Record<string, string>,
          ) =>
            request({
              method: 'POST',
              path: '/echo',
              headers: { 'content-type': 'application/json', ...headers },
              body,
            });
          const latin1 = await send(Buffer.from(text, 'latin1'), {
            'content-type': 'application/json; charset=latin1',
          });
          equal(latin1.status, 415, 'status for latin1');
          const wrong = await send(Buffer.from(text, 'latin1'), {});
          equal(wrong.status, 400, 'status for bytes that are not UTF-8');
          const zipped = await send(gzipSync(text), {
            'content-encoding': 'gzip',
          });
          equal(zipped.status, 415, 'status for gzip');
          const plain = await send(text, {});
          deepEqual(plain.body, { name: 'Zoë' }, 'body');
        },
      ),
    ),

    check("refuses a body over the app's limit, or the route's own", () =>
      bench.withApp(
        (app) =>
          app
            .post('/small', ({ readBody }) => readBody((body) => body))
            .post('/raw', async ({ readRawBody }) => {
              const bytes = await readRawBody();
              return { length: bytes.length };
            })
            .post('/large', { bodyLimit: '1kb' }, ({ readBody }) =>
              readBody((body) => body),
            ),
        async (request) => {
          const json = { text: 'x'.repeat(500) };
          for (const [path, status] of [
            ['/small', 413],
            ['/raw', 413],
            ['/large', 200],
          ] as const) {
            const response = await request({ method: 'POST', path, json });
            equal(response.status, status, `${path} status`);
          }
          const small = await request({
            method: 'POST',
            path: '/small',
            json: { text: 'x' },
          });
          equal(small.status, 200, 'status for a body within the limit');
        },
        { bodyLimit: 100 },
      ),
    ),

    check("refuses JSON that could change an object's prototype", () =>
      bench.withApp(
        (app) => app.post('/echo', ({ readBody }) => readBody((body) => body)),
        async (request) => {
          for (const body of [
            '{"__proto__":{"admin":true}}',
            '{"user":[{"constructor":{"prototype":{"admin":true}}}]}',
          ]) {
            const response = await request({
              method: 'POST',
              path: '/echo',
              headers: { 'content-type': 'application/json' },
              body,
            });
            equal(response.status, 400, `${body} status`);
          }
        },
      ),
    ),

    check('takes an empty JSON body for none', () =>
      bench.withApp(
        (app) =>
          app.post('/echo', ({ readBody }) =>
            readBody((body) => ({ none: body === undefined })),
          ),
        async (request) => {
          const response = await request({
            method: 'POST',
            path: '/echo',
            headers: { 'content-type': 'application/json' },
            body: '',
          });
          equal(response.status, 200, 'status');
          deepEqual(response.body, { none: true }, 'body');
        },
      ),
    ),

    check(
      'aborts call.signal when the client goes away, not after a response',
      async () => {
        const entered = gate();
        let completed: AbortSignal | undefined;
        let left: AbortSignal | undefined;
        await bench.withApp(
          (app) =>
            app
              .get('/quick', ({ signal }) => {
                completed = signal;
                return 'done';
              })
              .get('/hang', ({ signal }) => {
                left = signal;
                entered.open();
                return new Promise((resolve) => {
                  signal.addEventListener('abort', () => {
                    resolve('aborted');
                  });
                });
              }),
          async (request) => {
            const quick = await request({ method: 'GET', path: '/quick' });
            equal(quick.status, 200, 'GET /quick status');
            await delay(20);
            equal(
              completed?.aborted,
              false,
              'signal after a complete response',
            );
            const client = new AbortController();
            const pending = request({
              method: 'GET',
              path: '/hang',
              signal: client.signal,
            }).catch(() => undefined);
            await entered.opened;
            client.abort();
            await eventually(() => left?.aborted === true);
            equal(left?.aborted, true, 'signal once the client went away');
            equal(
              (left?.reason as { name?: unknown } | undefined)?.name,
              'AbortError',
              "the signal's reason",
            );
            await pending;
          },
        );
      },
    ),
  ];
}

/** A request whose JSON body can't be parsed. */
const MALFORMED = {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{"name":',
} as const;
