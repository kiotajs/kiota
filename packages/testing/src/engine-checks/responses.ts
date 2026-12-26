import { Readable } from 'node:stream';
import { HttpError, reply, type ResponseInfo } from '@kiotajs/core';
import { deepEqual, delay, equal, eventually, ok } from './assert.js';
import {
  PROBLEM,
  check,
  isEmpty,
  mediaType,
  type Bench,
  type EngineCheck,
} from './harness.js';

/** What a client gets. */
export function responseChecks(bench: Bench): readonly EngineCheck[] {
  return [
    check('sends text, JSON and bytes with their content type', () =>
      bench.withApp(
        (app) =>
          app
            .get('/text', () => 'Zoë')
            .get('/json', () => ({ name: 'Zoë' }))
            .get('/bytes', () => new TextEncoder().encode('Zoë'))
            .get('/csv', () =>
              reply(200, 'Zoë', { 'Content-Type': 'text/csv' }),
            ),
        async (request) => {
          for (const [path, type, body] of [
            ['/text', 'text/plain; charset=utf-8', 'Zoë'],
            ['/json', 'application/json; charset=utf-8', { name: 'Zoë' }],
            ['/bytes', 'application/octet-stream', 'Zoë'],
            ['/csv', 'text/csv; charset=utf-8', 'Zoë'],
          ] as const) {
            const response = await request({ method: 'GET', path });
            equal(response.status, 200, `${path} status`);
            equal(response.headers.get('content-type'), type, `${path} type`);
            deepEqual(response.body, body, `${path} body`);
            equal(response.headers.get('etag'), null, `${path} ETag`);
          }
        },
      ),
    ),

    check(
      "reports a value that can't be sent, and leaves its headers out",
      () =>
        bench.withApp(
          (app) =>
            app
              .get('/bigint', () =>
                reply(201, { id: 1n }, { 'x-reply': 'yes' }),
              )
              .get('/header', () => reply(201, 'text', { 'x-reply': 'a\nb' })),
          async (request) => {
            for (const path of ['/bigint', '/header']) {
              const response = await request({ method: 'GET', path }).catch(
                () => undefined,
              );
              if (response === undefined) continue;
              equal(response.status, 500, `${path} status`);
              equal(response.headers.get('x-reply'), null, `${path} header`);
            }
          },
        ),
    ),

    check('sends streams and Blobs as their bytes', () =>
      bench.withApp(
        (app) =>
          app
            .get('/node', () => Readable.from(['stre', 'amed']))
            .get('/web', () => new Blob(['streamed']).stream())
            .get('/blob', () => new Blob(['streamed'], { type: 'text/plain' }))
            .get('/empty', () => reply(202, Readable.from([]))),
        async (request) => {
          for (const path of ['/node', '/web', '/blob']) {
            const response = await request({ method: 'GET', path });
            equal(response.status, 200, `${path} status`);
            equal(response.body ?? '', 'streamed', `${path} body`);
          }
          const empty = await request({ method: 'GET', path: '/empty' });
          equal(empty.status, 202, 'empty stream status');
          equal(empty.body ?? '', '', 'empty stream body');
        },
      ),
    ),

    check('closes a stream it does not send, for HEAD', () => {
      const stream = Readable.from(['never sent']);
      return bench.withApp(
        (app) => app.get('/stream', () => stream),
        async (request) => {
          await request({ method: 'HEAD', path: '/stream' });
          ok(stream.destroyed, 'the stream is destroyed');
        },
      );
    }),

    check('reports a stream that fails before its first chunk', () =>
      bench.withApp(
        (app) =>
          app.get(
            '/broken',
            () =>
              new Readable({
                read() {
                  this.destroy(
                    new Error('Conformance: a broken stream (expected)'),
                  );
                },
              }),
          ),
        async (request) => {
          const response = await request({
            method: 'GET',
            path: '/broken',
          }).catch(() => undefined);
          ok(
            response === undefined || response.status >= 500,
            'a 5xx or a rejection',
          );
        },
      ),
    ),

    check('sends a header once for each of its values', () =>
      bench.withApp(
        (app) =>
          app
            .intercept((call, next) => {
              call.appendHeader('set-cookie', 'a=1');
              call.appendHeader('set-cookie', 'b=2');
              return next.handle(call);
            })
            .get('/', () => 'plain')
            .get('/own', () =>
              reply(200, 'own', { 'set-cookie': ['c=3', 'd=4'] }),
            ),
        async (request) => {
          const plain = await request({ method: 'GET', path: '/' });
          deepEqual(plain.headers.getSetCookie(), ['a=1', 'b=2'], 'cookies');
          const own = await request({ method: 'GET', path: '/own' });
          deepEqual(
            own.headers.getSetCookie(),
            ['c=3', 'd=4', 'a=1', 'b=2'],
            "cookies beside the reply's",
          );
        },
      ),
    ),

    check('sends a reply with its status, headers and body', () =>
      bench.withApp(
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
          ok(isEmpty(gone.body), 'empty body');
        },
      ),
    ),

    check('answers an HttpError with Problem Details', () =>
      bench.withApp(
        (app) =>
          app.get('/teapot', () => {
            throw new HttpError(418, 'Short and stout');
          }),
        async (request) => {
          const response = await request({ method: 'GET', path: '/teapot' });
          equal(response.status, 418, 'status');
          equal(mediaType(response), PROBLEM, 'content type');
        },
      ),
    ),

    check('tells hooks the final status, once the response is sent', () => {
      const seen: { info?: ResponseInfo; headersSent?: boolean | undefined } =
        {};
      return bench.withApp(
        (app, exchangeOf) =>
          app
            .get('/', () => reply(202, 'accepted'))
            .onResponse((call, info) => {
              seen.info = info;
              seen.headersSent = exchangeOf(call)?.headersSent;
            }),
        async (request) => {
          const response = await request({ method: 'GET', path: '/' });
          equal(response.status, 202, 'status');
          await eventually(() => seen.info !== undefined);
          equal(seen.info?.status, 202, 'status as the hook sees it');
          equal(seen.headersSent, true, 'headersSent once responded');
        },
      );
    }),

    check('reports headersSent as false before the response', () => {
      let before: boolean | undefined;
      return bench.withApp(
        (app, exchangeOf) =>
          app.get('/', (call) => {
            before = exchangeOf(call)?.headersSent;
            return 'ok';
          }),
        async (request) => {
          await request({ method: 'GET', path: '/' });
          equal(before, false, 'headersSent in the handler');
        },
      );
    }),

    check('reports a thrown value that is no Error', () => {
      // Each means something else to some server, such as "no error".
      const values = [undefined, null, 0, '', 'route', 'router'];
      return bench.withApp(
        (app) =>
          app.get('/thrown/:index', ({ params }) => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- What is checked.
            throw values[Number(params.index)];
          }),
        async (request) => {
          for (const [index, value] of values.entries()) {
            const outcome = await Promise.race([
              request({ method: 'GET', path: `/thrown/${String(index)}` }).then(
                ({ status }) => (status >= 500 ? 'reported' : status),
                () => 'reported',
              ),
              delay(1000).then(() => 'no answer'),
            ]);
            equal(outcome, 'reported', `throwing ${JSON.stringify(value)}`);
          }
        },
      );
    }),

    check('reports errors the app leaves to it, without answering 2xx', () =>
      bench.withApp(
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
  ];
}
