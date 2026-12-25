# Express engine

> **Package:** `@kiotajs/express`, with `express` 5 as a peer dependency

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @types/express # for TypeScript
```

`new ExpressEngine(options?)`, from `@kiotajs/express`, serves the application with Express 5 (install `express` 5 next
to it: it is a peer dependency). By default it creates an Express app that doesn't send
`X-Powered-By`. Pass your own as `express` to set it up as you like (it is used as it is, so it sends `X-Powered-By` unless you
`app.disable('x-powered-by')`); the application's routes are added to it on `start`, after whatever you added.
`engine.express` is the Express app either way, for anything the application doesn't cover, such as settings, middleware for
every request, or an error handler.

An application moves between the engines without a change to its routes: paths, [bodies](requests.md#reading-the-body),
[responses](responses.md#return-a-value) and [errors](errors.md) behave the same on each. What differs is what this page
describes, and the middleware you add.

## Options

| Option         | Type                   | Default                             | Description                                                                   |
| -------------- | ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| `express`      | `Express`              | `express()`, without `X-Powered-By` | The Express app to serve the application on.                                  |
| `createServer` | `(listener) => Server` | `createServer` of `node:http`       | Makes the [HTTP server](#the-http-server): for HTTPS, timeouts or WebSockets. |

## Express's request and response

Each request's scope holds Express's own request and response, under `ExpressRequestKey` and `ExpressResponseKey`. Take
them with [`inject`](handlers.md#functions-with-inject), or with `call.scope.get(...)`:

```ts
import { Application, inject } from '@kiotajs/core';
import {
  ExpressEngine,
  ExpressRequestKey,
  ExpressResponseKey,
} from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  .get(
    '/host',
    inject([ExpressRequestKey], (request) => request.hostname),
  )
  .post(
    '/theme/:name',
    inject([ExpressResponseKey], (response, { params }) => {
      response.cookie('theme', params.name, { httpOnly: true });
    }),
  );

const client = await testClient(app);
try {
  console.log(await (await client.get('/host')).text()); // 127.0.0.1
  const { headers } = await client.post('/theme/dark');
  console.log(headers.get('set-cookie')); // theme=dark; Path=/; HttpOnly
} finally {
  await client.close();
}
```

## The HTTP server

`engine.server` is the Node.js server, from when it listens (so in [`onReady`](lifecycle.md#lifecycle-hooks) hooks) until
the engine stops. Set its timeouts there: behind a load balancer, `keepAliveTimeout` should be longer than the
balancer's own idle timeout, or it may send a request on a connection Node.js is closing.

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const app = new Application(new ExpressEngine());
app.onReady(() => {
  const { server } = app.engine;
  if (server !== undefined) server.keepAliveTimeout = 65_000;
});
await app.start();
console.log(app.engine.server?.keepAliveTimeout); // 65000
await app.stop();
```

To make the server yourself, such as for HTTPS, pass `createServer`. The engine calls it once as it starts, with the
listener for the app's requests, and listens on what it returns:

```ts no-run
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const engine = new ExpressEngine({
  createServer: (listener) =>
    createServer(
      { key: readFileSync('key.pem'), cert: readFileSync('cert.pem') },
      listener,
    ),
});
await new Application(engine).start({ port: 443 });
```

A WebSocket library attaches to `engine.server` in an `onReady` hook, or handles its `upgrade` events. Those connections
are the library's: no interceptor or route sees them. `stop` waits for them until its timeout, then closes them, so
close them in an `onStopping` hook to stop at once.

## Request bodies

The application [reads the body itself](requests.md#reading-the-body), so an app needs no body parser for JSON, and
`request.body` stays `undefined`: it belongs to Express middleware. When middleware of yours has set it, `call.readBody`
checks that instead, which is how to read other types on one route, such as forms:
[`middleware(express.urlencoded())`](#on-a-group-or-a-route).

A body parser of your own takes the body's bytes away. Add `keepRawBody` as its `verify` option (`express.json`,
`express.urlencoded`, `express.text`) to keep them for [`call.readRawBody()`](requests.md#the-raw-bytes), or that
rejects. The `Buffer` that `express.raw()` leaves is returned as it is. Express's parsers decompress a body with a
`content-encoding`, so the bytes they leave are those of the decompressed one.

```ts
import express from 'express';
import { Application } from '@kiotajs/core';
import { ExpressEngine, keepRawBody } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine({
  express: express().use(express.urlencoded({ verify: keepRawBody })),
});
const app = new Application(engine).post('/hooks', async ({ readRawBody }) =>
  new TextDecoder().decode(await readRawBody()),
);

const client = await testClient(app);
try {
  const response = await client.post('/hooks', {
    body: 'event=paid',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  console.log(await response.text()); // event=paid
} finally {
  await client.close();
}
```

The bytes are kept as long as the request is, next to the parsed body.

## Middleware

The Express app sees each request first: what you added to it before `start` runs, then the application's route for the
request, if it has one, and then what you added later. The application answers what is left, with its `404`, its `405` or
the answer to an `OPTIONS` request, so a route or static files you add to Express at any time still work.

The application finds its route by `request.url` as middleware left it, so middleware can rewrite it.

### On a group or a route

`engine.express.use(...)` runs middleware for every request, or for a path you name. To run it for the routes of a group, or
one route, instead, `middleware(...handlers)` makes it an [interceptor](interceptors.md): give it to `group.intercept`
or a route's `interceptors` option, and it applies wherever the routes go, with no paths to repeat. It runs in the
interceptor's place with the route's `req` and `res`:

- `next()` goes on to the next interceptor and the handler.
- `next(error)`, a throw or a rejected promise is an error of the route: the app's [exception handlers](errors.md)
  answer it, and an `HttpError` is sent as Problem Details, as anywhere else. An Express-style client error, one with a
  `4xx` `status` or `statusCode` such as `express.json()`'s for a malformed body, becomes an `HttpError` with that
  status (its message as `detail` only when marked `expose`), so a catch-all `.exception(Error, 500)` doesn't turn it
  into a `500`.
- Answering without calling `next`, such as a rate limiter's `429`, answers the request: the handler doesn't run, and
  `onResponse` sees the status sent.

Several middleware run in the order given, as in `app.use(a, b)`. `next('route')` and `next('router')` skip routes,
which an interceptor can't do, so they are errors.

```ts
import type { RequestHandler } from 'express';
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine, middleware } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

/** Lets `limit` requests through per client IP, then answers 429. */
function perIp(limit: number): RequestHandler {
  const counts = new Map<string, number>();
  return (req, _res, next) => {
    const count = (counts.get(req.ip ?? '') ?? 0) + 1;
    counts.set(req.ip ?? '', count);
    if (count > limit) {
      next(
        new HttpError(429, 'Too many attempts', {
          headers: { 'retry-after': '60' },
        }),
      );
    } else {
      next();
    }
  };
}

const app = new Application(new ExpressEngine())
  .get('/products', () => [{ id: 1 }])
  .group('/auth', (auth) => {
    auth.intercept(middleware(perIp(1)));
    auth.post('/login', () => ({ token: 't' }));
  });

const client = await testClient(app);
try {
  await client.post('/auth/login');
  const second = await client.post('/auth/login');
  console.log(second.status, second.headers.get('retry-after')); // 429 60
  console.log((await client.get('/products')).status); // 200
} finally {
  await client.close();
}
```

A package's middleware works the same way, such as
[`express-rate-limit`](https://www.npmjs.com/package/express-rate-limit) with
`handler: (_req, _res, next) => next(new HttpError(429, ...))`, so its `429` is Problem Details too. Middleware that
needs [configuration](configuration.md), which is read as the app starts, can be a service:
`group.intercept(service(AuthLimit))` with a factory that returns `{ intercept: middleware(...) }` built from the
settings. It is a singleton by default, so its counters last as long as the app.

A group's interceptors run only for its own routes. So keep middleware that must see every request on
`engine.express`: CORS, whose preflight `OPTIONS` requests match no route, and static files.

## Errors

An error that is neither an `HttpError` nor mapped by an exception handler goes to Express's error handling, so an error
handler you add to `engine.express` can answer it. Add it after the routes: the engine adds them to Express as it starts
listening, after the start hooks, so add error handlers in an `onReady` hook or once `start` has resolved. One added
before then, `onStart` included, comes before the routes and never sees their errors. When no error handler answers it,
the application does, with a `500`: see [Errors nothing answers](errors.md#errors-nothing-answers).

An error of Express or its middleware goes through the application like a request no route matched: its interceptors,
exception handlers and response hooks see it, as an `HttpError` when it is the client's (one with a `4xx` `status` or
`statusCode`). Its message is the `detail` only when it is marked `expose`, as those of Express's own client errors are,
and string `headers` it carries are sent.

```ts
import express, { type ErrorRequestHandler } from 'express';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine({
  express: express().use(express.urlencoded()),
});
const app = new Application(engine).get('/fail', () => {
  throw Object.assign(new Error('Not found'), { status: 404 });
});

// Error handlers go after the routes, so add them once the app has started
// (or in an `onReady` hook). Before then, `onStart` included, they would
// come before the routes and never see their errors.
const client = await testClient(app);
try {
  const errors: ErrorRequestHandler = (
    error: Error & { status?: number },
    _req,
    res,
    _next,
  ) => {
    res.status(error.status ?? 500).json({ error: error.message });
  };
  engine.express.use(errors);

  console.log(await (await client.get('/fail')).json()); // { error: 'Not found' }
} finally {
  await client.close();
}
```
