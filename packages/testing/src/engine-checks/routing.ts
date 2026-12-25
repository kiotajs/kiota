import { reply } from '@kiotajs/core';
import { deepEqual, equal, eventually, ok } from './assert.js';
import {
  PROBLEM,
  check,
  isEmpty,
  mediaType,
  type Bench,
  type EngineCheck,
} from './harness.js';

/** Which route answers a request, and what answers one without a route. */
export function routingChecks<Req, Res>(
  bench: Bench<Req, Res>,
): readonly EngineCheck[] {
  return [
    check('routes by method and path, with path parameters', () =>
      bench.withApp(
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
      bench.withApp(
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

    check(
      'ignores case in the text of a path, and keeps it in parameters',
      () =>
        bench.withApp(
          (app) => app.get('/Users/:id', ({ params }) => ({ id: params.id })),
          async (request) => {
            for (const path of ['/users/Ada', '/USERS/Ada']) {
              const response = await request({ method: 'GET', path });
              equal(response.status, 200, `${path} status`);
              deepEqual(response.body, { id: 'Ada' }, `${path} body`);
            }
          },
        ),
    ),

    check('answers with the first route added of those that match', () =>
      bench.withApp(
        (app) =>
          app
            .get('/:section/list', ({ params }) => ({ ...params }))
            .get('/users/:id', ({ params }) => ({ ...params })),
        async (request) => {
          const both = await request({ method: 'GET', path: '/users/list' });
          deepEqual(both.body, { section: 'users' }, '/users/list body');
          const one = await request({ method: 'GET', path: '/users/7' });
          deepEqual(one.body, { id: '7' }, '/users/7 body');
        },
      ),
    ),

    check('leaves a trailing slash out of a wildcard', () =>
      bench.withApp(
        (app) => app.get('/files/*rest', ({ params }) => ({ ...params })),
        async (request) => {
          for (const [path, rest] of [
            ['/files/a/b', 'a/b'],
            ['/files/a/b/', 'a/b'],
            ['/files/a%2F', 'a/'],
          ] as const) {
            const response = await request({ method: 'GET', path });
            equal(response.status, 200, `${path} status`);
            deepEqual(response.body, { rest }, `${path} body`);
          }
        },
      ),
    ),

    check('matches a path a URL has to encode', () =>
      bench.withApp(
        (app) => app.get('/café menu/:id', ({ params }) => ({ id: params.id })),
        async (request) => {
          const path = '/caf%C3%A9%20menu/7';
          const response = await request({ method: 'GET', path });
          equal(response.status, 200, 'status');
          deepEqual(response.body, { id: '7' }, 'body');
        },
      ),
    ),

    check('answers HEAD with the GET route, without a body', () =>
      bench.withApp(
        (app) =>
          app
            .route('HEAD', '/own', () =>
              reply(200, undefined, { 'x-conformance': 'head' }),
            )
            .get('/own', () => 'get')
            .get('/items', () =>
              reply(200, 'items', { 'x-conformance': 'get' }),
            )
            .get('/stream', () => new Blob(['streamed']).stream()),
        async (request) => {
          for (const [path, header] of [
            ['/items', 'get'],
            ['/own', 'head'],
            ['/stream', null],
          ] as const) {
            const response = await request({ method: 'HEAD', path });
            equal(response.status, 200, `${path} status`);
            equal(
              response.headers.get('x-conformance'),
              header,
              `${path} header`,
            );
            ok(isEmpty(response.body), `${path} has no body`);
          }
        },
      ),
    ),

    check(
      'answers a request no route matches: a 404, or a 405 for another method',
      () =>
        bench.withApp(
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
            equal(wrongMethod.status, 405, 'status for another method');
            equal(
              wrongMethod.headers.get('allow'),
              'GET, HEAD',
              'its Allow header',
            );
          },
        ),
    ),

    check('has the app answer a malformed path with 400', () => {
      let status: number | undefined;
      return bench.withApp(
        (app) =>
          app
            .intercept((call, next) => {
              call.setHeader('x-conformance', 'yes');
              return next.handle(call);
            })
            .get('/items/:id', ({ params }) => params.id)
            .onResponse((_call, info) => {
              status = info.status;
            }),
        async (request) => {
          for (const path of ['/items/%E0%A4%A', '/unknown/%zz']) {
            const response = await request({ method: 'GET', path });
            equal(response.status, 400, `${path} status`);
            equal(mediaType(response), PROBLEM, `${path} content type`);
            equal(
              response.headers.get('x-conformance'),
              'yes',
              'call.setHeader',
            );
          }
          await eventually(() => status !== undefined);
          equal(status, 400, 'status as the hook sees it');
        },
      );
    }),

    check('answers OPTIONS for a path with its methods', () =>
      bench.withApp(
        (app) =>
          app
            .intercept((call, next) => {
              call.setHeader('x-conformance', 'yes');
              return next.handle(call);
            })
            .post('/items', () => 'added')
            .get('/items', () => 'items')
            .route('OPTIONS', '/own', () => reply(200, 'own')),
        async (request) => {
          const response = await request({ method: 'OPTIONS', path: '/items' });
          equal(response.status, 204, 'status');
          equal(response.headers.get('allow'), 'GET, HEAD, POST', 'Allow');
          equal(
            response.headers.get('x-conformance'),
            'yes',
            "a header of the app's interceptor",
          );
          const own = await request({ method: 'OPTIONS', path: '/own' });
          equal(own.status, 200, 'status of an OPTIONS route');
          const missing = await request({ method: 'OPTIONS', path: '/none' });
          equal(missing.status, 404, 'status for an unknown path');
        },
      ),
    ),
  ];
}
