# Routing

> **Package:** `@kiotajs/core`

Routing decides which code answers a request. A route pairs a method and a path with a handler, the code that answers
the requests it matches. Routes are added to the [application](application.md), directly or from a [module](modules.md),
before it starts.

## Define a route

`app.route(method, path, handler)` adds a route, and `get`, `post`, `put`, `patch` and `delete` are shortcuts for it.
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

await using client = await testClient(app);

console.log(await (await client.get('/users/me')).json()); // { id: 'me' }
console.log(await (await client.get('/users/7')).json()); // { id: '7' }
console.log(await (await client.put('/users/7')).json()); // { updated: '7' }
```

A handler is one of three things:

- a **function**, called with the request's [`Call`](requests.md), as above;
- a **`RequestHandler`** object, anything with a `handle(call)` method;
- **`service(key)`**, a `RequestHandler` resolved from the container for each request (see [Handlers as
  services](handlers.md)).

What the handler returns is the response (see [Responses](responses.md)), and what it throws can answer with an error
(see [Handling errors](errors.md)).

## Path patterns

Paths use the engine's syntax. On Express 5, and on `TestEngine`, which matches as Express does:

- a literal segment matches itself: `/users`;
- `:name` captures one segment, read with `call.params.name` (typed from the path, see
  [Requests](requests.md#reading-the-request)) or `call.param('name')`: `/users/:id`;
- `*name` captures the rest of the path: `/files/*path`. Express gives it as an array of segments, and the call joins
  them with `/`;
- case, and one trailing slash, are ignored.

Express has more syntax, such as optional groups (`/users{/:id}`). [The Express engine](express.md) supports all of it,
while `TestEngine` refuses it at `start`.

## Route order

- Two routes with the same method and path are refused when the second is added, with `ApplicationError`: the second
  would never run. Paths compare as Express matches them, ignoring case, one trailing slash and parameter names, so
  `/users/:id` and `/Users/:name/` are the same route.
- Routes match in the order they were added, as on Express, so a route that an earlier one matches entirely is refused
  too, with `ApplicationError`: after `/users/:id`, `/users/me` would never run, and after `/files/*path`,
  `/files/readme` wouldn't either. Add the more specific route first. Only literal segments, whole-segment `:name`
  parameters and a last `*name` are compared; a path with other Express syntax, such as `{.:format}`, isn't checked.
- Express answers a `HEAD` request with the first route for its path that has `GET` or `HEAD`, so a `HEAD` route added
  after a `GET` route for the same path is refused the same way. Add the `HEAD` route first.

## Group routes

`app.group(prefix, (group) => ...)` adds routes under `prefix`. Groups nest, and modules can add them too. A group, and
a single route, can have [interceptors](interceptors.md) of their own:

- `group.intercept(...)` applies to every route of the group, including ones added before it.
- `options.intercept` on a route lists interceptors for that route only.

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
      .delete('/cache', () => 'cleared', {
        intercept: [
          (call, next) => {
            if (call.headers.get('x-user') !== 'admin') {
              throw new HttpError(403);
            }
            return next.handle(call);
          },
        ],
      });
  });

await using client = await testClient(app);

console.log((await client.get('/')).status); // 200
console.log((await client.get('/api/me')).status); // 401
const me = await client.get('/api/me', { headers: { 'x-user': 'ada' } });
console.log(await me.json()); // { user: 'ada' }
const clear = await client.delete('/api/cache', {
  headers: { 'x-user': 'ada' },
});
console.log(clear.status); // 403
```

## Details

- A string, a symbol or a `Token` passed as a handler without `service()` is refused when the route is added. A class
  passed without it is a function like any other, so kiota calls it (without `new`) on every request and fails there:
  TypeScript rejects it, plain JavaScript doesn't.
- `params` is empty for a request no route matched. `param` reads only the parameter's own key, so `param('toString')`
  is a missing parameter, a `400`, like a typo in the name.
- `start` validates the container with the engine's request and response keys as `scopeValues`, so an alias to the
  request is not reported as missing.
- `HEAD` and `OPTIONS` have no shortcuts: `app.route('OPTIONS', path, handler)` adds one. On Express, a `HEAD` request
  runs the `GET` route, and an `OPTIONS` request is answered with an `Allow` header unless a route answers it (see
  [Express engine](express.md#head-and-options)).
