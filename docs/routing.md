# Routing

> **Package:** `@kiotajs/core`

Routing decides which code answers a request. A route pairs a method and a path with a handler, the code that answers
the requests it matches. Routes are added to the [application](application.md), directly or from a [module](modules.md),
before it starts.

## Define a route

`app.route(method, path, handler)` adds a route, and `get`, `post`, `put`, `patch` and `delete` are shortcuts for it. A
route's options, such as the [schemas of its input](requests.md#declare-the-input), go before the handler: `app.get(path,
options, handler)`.
Routes match in the order they were added, so add the more specific one first, such as `/users/me` before `/users/:id`
(see [Route order](#route-order)).

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  .get('/users/me', () => ({ id: 'me' }))
  .get('/users/:id', ({ params }) => ({ id: params.id }))
  .route('PUT', '/users/:id', ({ params }) => ({ updated: params.id }));

const client = await testClient(app);
try {
  console.log(await (await client.get('/users/me')).json()); // { id: 'me' }
  console.log(await (await client.get('/users/7')).json()); // { id: '7' }
  console.log(await (await client.put('/users/7')).json()); // { updated: '7' }
} finally {
  await client.close();
}
```

A handler is one of three things:

- a **function**, called with the request's [`Call`](requests.md), as above;
- a **`Handler`** object, anything with a `handle(call)` method;
- **`service(key)`**, a `Handler` resolved from the container for each request (see [Handlers as
  services](handlers.md)).

What the handler returns is the response (see [Responses](responses.md)), and what it throws can answer with an error
(see [Handling errors](errors.md)).

## Path patterns

A path has the same syntax on every engine, and a route with any other is refused when it is added, with
`ApplicationError`:

- a literal segment matches itself, in any case: `/users`. Write text that a URL encodes either way: `/café` also
  matches `/caf%C3%A9`, as clients send it;
- `:name` captures one whole segment, read with `call.params.name` (typed from the path, see
  [Requests](requests.md#reading-the-request)): `/users/:id`;
- `*name` captures the rest of the path, slashes included, and comes last: `/files/*path`;
- one trailing slash is ignored, and is not part of a wildcard's value.

There are no optional parts, patterns or parameters inside a segment. Add two routes for `/users` and `/users/:id`, and
take `/files/:file` apart in the handler, or check it with a [`params` schema](requests.md#declare-the-input), where only
some names are valid. A name is a JavaScript identifier, used once in a path, its group's prefixes included.

## Route order

- Two routes with the same method and path are refused when the second is added, with `ApplicationError`: the second
  would never run. Paths compare as they match, ignoring case, one trailing slash and parameter names, so
  `/users/:id` and `/Users/:name/` are the same route.
- Routes match in the order they were added, so a route that an earlier one matches entirely is refused
  too, with `ApplicationError`: after `/users/:id`, `/users/me` would never run, and after `/files/*path`,
  `/files/readme` wouldn't either. Add the more specific route first.
- A `GET` route answers `HEAD` requests too, without a body, and the first route that matches wins, so a `HEAD` route added
  after a `GET` route for the same path is refused the same way. Add the `HEAD` route first.

## Group routes

`app.group(prefix, (group) => ...)` adds routes under `prefix`. Groups nest, and modules can add them too. A group, and
a single route, can have [interceptors](interceptors.md) of their own (and [documentation](#describe-routes)):

- `group.intercept(...)` applies to every route of the group, including ones added before it.
- `options.interceptors` on a route lists interceptors for that route only.

The app's interceptors run outermost, then each enclosing group's, then the route's own, each list in the order given.

```ts
import {
  Application,
  HttpError,
  type InterceptorFunction,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const requireUser: InterceptorFunction = (call, next) => {
  if (!call.headers.has('x-user')) throw new HttpError(401);
  return next.handle(call);
};

const app = new Application(new ExpressEngine())
  .get('/', () => 'public')
  .group('/api', (api) => {
    api
      .intercept(requireUser)
      .get('/me', ({ headers }) => ({ user: headers.get('x-user') }))
      .delete(
        '/cache',
        {
          interceptors: [
            (call, next) => {
              if (call.headers.get('x-user') !== 'admin') {
                throw new HttpError(403);
              }
              return next.handle(call);
            },
          ],
        },
        () => 'cleared',
      );
  });

const client = await testClient(app);
try {
  console.log((await client.get('/')).status); // 200
  console.log((await client.get('/api/me')).status); // 401
  const me = await client.get('/api/me', { headers: { 'x-user': 'ada' } });
  console.log(await me.json()); // { user: 'ada' }
  const clear = await client.delete('/api/cache', {
    headers: { 'x-user': 'ada' },
  });
  console.log(clear.status); // 403
} finally {
  await client.close();
}
```

## Split routes across files

A function that adds a group's routes can live in a file of its own. Type its argument with the group's prefix, and its
handlers see the prefix's parameters: `RouteGroup<Prefix>`. A helper typed for one prefix doesn't compile under another,
so it can't be mounted where its parameters don't exist:

- With the full prefix, such as `RouteGroup<'/admin/shops/:shopId'>`, for a helper mounted in one place. Inside
  nested groups the full prefix includes the outer ones.
- With a pattern, such as ``RouteGroup<`${string}/:shopId`>``, for a helper that fits any prefix ending in `:shopId`.

`group.prefix` holds the full prefix at run time too, such as for log messages.

```ts
import { Application, type RouteGroup } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

// orders.ts: mounted in one place.
function shopOrders(shops: RouteGroup<'/admin/shops/:shopId'>): void {
  shops.get('/orders/:orderId', ({ params }) => ({
    shop: params.shopId,
    order: params.orderId,
  }));
}

// settings.ts: fits any prefix that ends in :shopId.
function shopSettings(shops: RouteGroup<`${string}/:shopId`>): void {
  shops.get('/settings', ({ params }) => ({ shop: params.shopId }));
}

const app = new Application(new ExpressEngine())
  .group('/admin', (admin) => {
    admin.group('/shops/:shopId', (shops) => {
      shopOrders(shops);
      shopSettings(shops);
    });
  })
  .group('/store/:shopId', shopSettings);

const client = await testClient(app);
try {
  console.log(await (await client.get('/admin/shops/s1/orders/o2')).json()); // { shop: 's1', order: 'o2' }
  console.log(await (await client.get('/store/s1/settings')).json()); // { shop: 's1' }
} finally {
  await client.close();
}
```

## Describe routes

Two route options say what a route does, beside [its input](requests.md#declare-the-input):

- `responses`, what it answers by status: a schema, or `{ description, schema?, contentType?, headers? }`. kiota checks
  handlers against them [as it compiles and at run time](responses.md#check-responses-against-their-schemas).
- `docs`, which only describes, and changes nothing: `summary`, `description`, `tags`, `operationId`, `deprecated`,
  `hidden` (leave it out of generated documents), `security` (OpenAPI security requirements, such as
  `[{ bearerAuth: [] }]`, or `[]` for a public route) and `extensions`, free-form entries for other tools.

An option kiota doesn't know, such as a misspelled `interceptors`, is refused when the route or group is added.

`app.group(prefix, options, define)` takes `responses` and `docs` for every route in the group, with the `tags`,
`deprecated`, `hidden`, `security` and `extensions` of `docs`: tags are added before the route's own, and the route's own
values win (a route's `security` replaces the group's).

`app.routes()` lists the routes added so far, with their full paths, [declared input](requests.md#declare-the-input)
and merged documentation, never their handlers. Each has its path in `segments` too, for a tool that writes paths in
another syntax. Tools that describe the app, such as an OpenAPI generator, read it. A module reads it in an `onStart`
hook, when every route has been added. While a request runs, [`call.route`](interceptors.md#go-by-the-route) is the one
that answers it.

```ts
import { z } from 'zod';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const Order = z.object({ id: z.string() });

const app = new Application(new ExpressEngine())
  .get('/health', { docs: { hidden: true } }, () => 'ok')
  .group(
    '/admin',
    {
      responses: { 401: { description: 'Not signed in' } },
      docs: { tags: ['admin'] },
    },
    (admin) => {
      admin.post(
        '/orders',
        {
          body: z.object({ cartId: z.string() }),
          responses: {
            201: Order,
            409: { description: 'Cart already completed' },
          },
          docs: { summary: 'Create an order', tags: ['orders'] },
        },
        () => ({ id: 'o1' }),
      );
    },
  );

for (const route of app.routes()) {
  console.log(
    route.method,
    route.path,
    route.docs.tags,
    Object.keys(route.responses ?? {}),
  );
}
// GET /health undefined []
// POST /admin/orders [ 'admin', 'orders' ] [ '201', '401', '409' ]
```

## Details

- A `Token` passed as a handler without `service()` is refused when the route is added. A class
  passed without it is a function like any other, so kiota calls it (without `new`) on every request and fails there:
  TypeScript rejects it, plain JavaScript doesn't.
- `params` is empty for a request no route matched. It is answered `404`, or `405` with an `Allow` header when the path
  has routes for other methods, through the app's interceptors.
- `start` builds the container with the engine's request and response keys as `scopeKeys`, so an alias to the
  request is not reported as missing.
- `HEAD` and `OPTIONS` have no shortcuts, since the application answers them itself. A `HEAD` request runs the `GET`
  route and gets its headers without the body. An `OPTIONS` request for a path with routes gets a `204`, with an `Allow`
  header that lists its methods. `app.route('OPTIONS', path, handler)` adds a route for one instead, and a framework's
  CORS middleware answers a preflight before the application does.
