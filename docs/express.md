# Express engine

> **Package:** `@kiotajs/express`, with `express` 5 as a peer dependency

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @types/express # for TypeScript
```

`new ExpressEngine(options?)`, from `@kiotajs/express`, serves the application with Express 5 (install `express` 5 next
to it: it is a peer dependency). By default it creates an Express app that parses JSON bodies and doesn't send
`X-Powered-By`. Pass your own `app` to set it up as you like (it is used as it is, so it sends `X-Powered-By` unless you
`app.disable('x-powered-by')`); the application's routes are added to it on `start`, after whatever you added. `engine.app` is
the Express app either way, for anything the application doesn't cover, such as settings, middleware for every request,
or an error handler.

## Options

| Option | Type      | Default                                                                        | Description                                  |
| ------ | --------- | ------------------------------------------------------------------------------ | -------------------------------------------- |
| `app`  | `Express` | `express().use(express.json({ verify: keepRawBody }))`, without `X-Powered-By` | The Express app to serve the application on. |

`ExpressRequest` and `ExpressResponse` are the tokens for the current request and response, `ExpressModule` is
`Module<ExpressEngine>`, a module whose `app.engine` is the `ExpressEngine` (so
`app.engine.app.use(...)` adds middleware), and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`, for a function that adds a group's routes (see [Split routes across files](routing.md#split-routes-across-files)).

## Responses

Express sends what a handler returns as follows: strings as `text/plain` unless the handler set a type (so a string that
echoes input is never served as HTML), bytes (a `Buffer`, a `Uint8Array` or another typed array, or an `ArrayBuffer`) as
they are, as `application/octet-stream` unless the handler set a type, and anything else as JSON, keeping any status or
headers the handler set.

## Reading the request

`call.path` is Express's `req.path`, `call.params` its `req.params`, with a wildcard parameter (`/files/*rest`), which
Express gives as an array of segments, joined with `/`. `call.query` is parsed from the URL, not from Express's
`req.query`, so the `query parser` setting doesn't change it. `call.headers` holds `req.headers`, with a repeated header
joined by `, ` as `Headers` does.

## Raw request bodies

`call.rawBody()` gives the body's bytes, typed `Uint8Array` and a `Buffer` at run time. The default app keeps them for the JSON bodies it parses, and a
request with no body gives an empty `Buffer`. With an app you pass, add `keepRawBody` as the `verify` option of its body
parsers (`express.json`, `express.urlencoded`, `express.text`), or use `express.raw()` on the paths that need the bytes,
whose `Buffer` body `rawBody` returns as is. Otherwise `rawBody` rejects, as it does for a body no parser read.

```ts
import express from 'express';
import { Application } from '@kiotajs/core';
import { ExpressEngine, keepRawBody } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine({
  app: express()
    .use(express.json({ verify: keepRawBody }))
    .use(express.urlencoded({ verify: keepRawBody })),
});
const app = new Application(engine).post('/hooks', async ({ rawBody }) =>
  new TextDecoder().decode(await rawBody()),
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

## Errors

An error that is neither an `HttpError` nor mapped by an exception handler goes to Express's error handling. Unless an
error handler of yours answers it, the engine sends Problem Details, as for an `HttpError`. One with a `4xx` `status`
(or `statusCode`), such as Express's own for a malformed JSON body or a bad `%` escape in a path, is the client's
mistake: it keeps its status and isn't logged. Any other is a server error: it is answered with its `5xx` status, or
`500`, and logged. Either way the error's message is the `detail` only when it is marked `expose` (as Express's client
errors are), so a server error's message and stack never reach the client, and string `headers` it carries (such as
`Retry-After`) are sent. Add an error handler to `engine.app` to answer errors your own way, after the routes: the engine adds
them to Express as it starts listening, after the start hooks, so add error handlers in an `onReady` hook or once
`start` has resolved. One added before then, `onStart` included, comes before the routes and never sees their errors. An error after the response has begun can't be answered any more, so Express cuts the connection
and the client sees the response is incomplete. An error after the response is complete, such as a scoped service
failing to dispose, and one no error handler answered go to the app's [log](logging.md), with `log.error`.

```ts
import express, { type ErrorRequestHandler } from 'express';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine({
  app: express().use(express.json()).use(express.urlencoded()),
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
  engine.app.use(errors);

  console.log(await (await client.get('/fail')).json()); // { error: 'Not found' }
} finally {
  await client.close();
}
```
