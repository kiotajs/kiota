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

## Options

| Option         | Type                   | Default                             | Description                                                                   |
| -------------- | ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| `express`      | `Express`              | `express()`, without `X-Powered-By` | The Express app to serve the application on.                                  |
| `createServer` | `(listener) => Server` | `createServer` of `node:http`       | Makes the [HTTP server](#the-http-server): for HTTPS, timeouts or WebSockets. |
| `bodyLimit`    | `number \| string`     | `'100kb'`                           | The largest [request body](#request-bodies) the engine reads.                 |

`ExpressRequest` and `ExpressResponse` are the tokens for the current request and response, `ExpressModule` is
`Module<ExpressEngine>`, a module whose `app.engine` is the `ExpressEngine` (so `app.engine.express.use(...)` adds
middleware), and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`, for a function that adds a group's routes
(see [Split routes across files](routing.md#split-routes-across-files)).

## Responses

Express sends what a handler returns as follows: strings as `text/plain` unless the handler set a type (so a string that
echoes input is never served as HTML), bytes (a `Buffer`, a `Uint8Array` or another typed array, or an `ArrayBuffer`) as
they are, as `application/octet-stream` unless the handler set a type, and anything else as JSON, keeping any status or
headers the handler set. A readable stream (Node.js or web) or a `Blob` is sent as its bytes, a `Blob` with its own type
and length. The headers go out with the stream's first chunk, so one that fails before it, such as a file that isn't
there, is answered as an error; one that fails later cuts the connection.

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

The engine parses a JSON body (up to `bodyLimit`, 100 KB by default) when the app first asks for it, through a route's `body` schema
or `call.readBody`. So interceptors run first, and one that answers `401` spares the parsing. A malformed body is an
`HttpError` `400`, one too large a `413` and one of another type a `415`, which your exception handlers and response hooks see. `request.body` stays
`undefined`: it belongs to Express middleware. When middleware of yours has set it, `call.readBody` checks that instead,
which is how to read other types, or allow larger bodies on one route:
[`middleware(express.urlencoded())`](#on-a-group-or-a-route). JSON is `application/json`, `text/json` and any type that
ends in `+json`.

## Reading the request

`call.path` is Express's `req.path`, `call.params` its `req.params`, with a wildcard parameter (`/files/*rest`), which
Express gives as an array of segments, joined with `/`. `call.query` is parsed from the URL, not from Express's
`req.query`, so the `query parser` setting doesn't change it. `call.headers` holds `req.headers`, with a repeated header
joined by `, ` as `Headers` does.

## Raw request bodies

`call.readRawBody()` gives the body's bytes, typed `Uint8Array` and a `Buffer` at run time. It works for a body of any type, read
or not, and a request with no body gives an empty `Buffer`. Only a body parser of your own takes the bytes away: add
`keepRawBody` as its `verify` option (`express.json`, `express.urlencoded`, `express.text`) to keep them, or `readRawBody`
rejects. A `Buffer` that `express.raw()` left is returned as is. Those two give a compressed body (one with a
`content-encoding`) decompressed, since Express's parsers do; left to the engine, its bytes are the ones that arrived.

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

## HEAD and OPTIONS

They have no shortcuts, since Express answers them itself: a `HEAD` request runs the `GET` route and sends no body, and
an `OPTIONS` request gets an `Allow` header listing the path's methods. Add `app.route('OPTIONS', path, handler)` to
answer it yourself instead.

## Middleware

Middleware works whether you add it before or after `start`: the application's 404 runs only once Express has finished
with a request without answering it, so Express still answers `OPTIONS` requests itself.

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
`group.intercept(service(AuthLimit))` with a factory that returns `{ interceptors: middleware(...) }` built from the
settings. It is a singleton by default, so its counters last as long as the app.

An interceptor runs only for requests a route matched. So keep middleware that must see every request on
`engine.express`: CORS, whose preflight `OPTIONS` requests match no route, and the app's 404s.

## Errors

An error that is neither an `HttpError` nor mapped by an exception handler goes to Express's error handling. Unless an
error handler of yours answers it, the engine sends Problem Details, as for an `HttpError`. A client error from Express
or its middleware (an `HttpError`, or an error with a `4xx` `status` or `statusCode`), such as for a bad `%` escape in a
path, goes through the app like a request no route matched: its interceptors, exception handlers and response hooks see
it as an `HttpError`. Any other is a server error: it is answered with its `5xx` status, or
`500`, and logged. Either way the error's message is the `detail` only when it is marked `expose` (as Express's client
errors are), so a server error's message and stack never reach the client, and string `headers` it carries (such as
`Retry-After`) are sent. Add an error handler to `engine.express` to answer errors your own way, after the routes: the
engine adds them to Express as it starts listening, after the start hooks, so add error handlers in an `onReady` hook or
once `start` has resolved. One added before then, `onStart` included, comes before the routes and never sees their
errors. An error after the response has begun can't be answered any more, so Express cuts the connection and the client
sees the response is incomplete. An error after the response is complete, such as a scoped service failing to dispose,
and one no error handler answered go to the app's [log](logging.md), with `log.error`.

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
