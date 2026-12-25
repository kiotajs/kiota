# Writing an engine

> **Packages:** `@kiotajs/core/engine` for the `HttpEngine` interface and its helpers, `@kiotajs/testing` for
> `engineChecks`

An `Application` doesn't serve HTTP itself: an engine does, through the `HttpEngine` interface. `ExpressEngine`, in
`@kiotajs/express`, and `FastifyEngine`, in `@kiotajs/fastify`, are two. This page is for writing another, on another server. To build an app, start with [Creating a
project](getting-started.md) instead.

An engine implements `HttpEngine<Req, Res>`, where `Req` and `Res` are its server's own request and response objects.
It and the types around it come from `@kiotajs/core/engine`, the entry point for engine authors and test tools (apps
need none of it). The application calls `route` and `fallback` as it starts, before the engine's `start`:

| Member                | What the application uses it for                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request`, `response` | The keys each request's scope holds the request and response under.                                                                                                                                                                            |
| `route(route)`        | Called for each route on `start`. Call `route.handle(exchange)` for each matching request, the first route that matches winning and a `GET` route also answering `HEAD`; throw for a path it can't serve.                                      |
| `routeOptions`        | Optional: the names a route's `engine` option may have, such as `['config']`; the app refuses the rest. `route` gets the option as `route.options`, and types it: `route(route: EngineRoute<Req, Res, MyOptions>)`.                            |
| `fallback(handle)`    | Called once on `start`. Call `handle(exchange)` for each request nothing else answered, and `handle(exchange, httpError)` for one the server refused itself, such as a malformed path.                                                         |
| `start(options)`      | Listen on `options.port` and `options.host`; resolve to `{ host, port }`, with `secure: true` for HTTPS. Report to `options.log` (see below).                                                                                                  |
| `stop(options)`       | Stop listening, close keep-alive connections as their requests end, and resolve once requests in flight are done; after `options.timeout` ms, close their connections. Called after a start that failed too, to release what the engine holds. |

For each request, the engine makes an `EngineExchange<Req, Res>`: the request and response objects, and what the
application asks of them while it handles the request. A class with a field for each is the simplest way, and keeps any
state a request needs (such as its abort signal) in one place:

| Member            | What the application uses it for                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request`         | The server's request object: `call.request`.                                                                                                                                                                                                     |
| `response`        | The server's response object: `call.response`.                                                                                                                                                                                                   |
| `readRequest()`   | Return a `RequestView` (method, path, params, query, headers), for the call. Called at most once.                                                                                                                                                |
| `readBody()`      | Read and parse the body (or return `undefined`), for `call.readBody` and a route's `body` schema. Called at most once, and only when asked for; throw an `HttpError` for a body that can't be read, a `415` for a type the engine doesn't parse. |
| `readRawBody()`   | Optional: the body's bytes as they arrived (empty for none), or `undefined` when they are gone, for `call.readRawBody`. Called before or after `readBody`.                                                                                       |
| `signal()`        | Optional: an `AbortSignal` that aborts (reason: an `AbortError`) when the connection closes before the response is complete, for `call.signal`.                                                                                                  |
| `respond(reply)`  | Send a `Reply` (status, headers, body), unless a response was already sent. Not called when a handler responds itself.                                                                                                                           |
| `headersSent()`   | Whether the response has begun. The app won't answer errors after that.                                                                                                                                                                          |
| `getHeader(name)` | Optional: the header (any case) as the response already has it, so `call.setHeader` doesn't replace it and `call.appendHeader` adds to it.                                                                                                       |
| `statusCode()`    | The response's status as sent, for `onResponse` hooks.                                                                                                                                                                                           |
| `finished()`      | Resolve once the response is complete or its connection closed (at once if already complete).                                                                                                                                                    |

`route.handle` and the fallback's `handle` run the whole request on the application's side, scope included, and reject
when it fails. That can happen after the response was sent, when the request's scope fails to dispose: then report the
error without touching the response. Otherwise answer it the server's way, such as with a `500` (`ExpressEngine` and `FastifyEngine` send
Problem Details, as the app does for an `HttpError`). Either way, report the errors no caller gets back to
`options.log`, the application's logger, given to `start`: they log both with `log.error`. An engine that
hands errors back to a caller, as `TestEngine` rejects its calls, needn't log them.

After a request's handling, the application awaits `finished()` before it runs `onResponse` hooks and disposes the
request's scope, so a handler that responds itself later (a stream, a callback) keeps its scoped services and the hooks
see the final status. Resolve on the connection closing too, so a client that goes away doesn't hold the scope open.

`readRequest` reports the request in web-standard types, so code reads it the same way on every engine: `method` in
capitals, `path` without the query string, `params` as strings (empty when no route matched), `query` as a
`URLSearchParams` and `headers` as a `Headers`. Give the route's parameters under the names its path declares.

`respond` receives every value a handler returns as a `Reply`: a `status` (or `undefined` to keep the one already set),
`headers`, and a `body` (`undefined` for none). How the body is encoded is the engine's choice. Express's rules are a
good default: strings as `text/plain` unless a type was set, bytes (buffers, other typed arrays and `ArrayBuffer`s) as
they are, anything else as JSON. A readable stream (Node.js or web) or a `Blob` goes out as its bytes: resolve once it is
sent, reject when it fails, and destroy it when the client goes away. A header whose value is an array is sent once for
each, and a `HEAD` request gets no body.

Don't read the body before `readBody` asks. A request an interceptor refuses, or that no route matches, then never has
its body parsed, and a malformed or too large one is an `HttpError` the app answers like any other, with the headers its
interceptors set, its exception handlers and its response hooks. The same goes for what the server refuses before a
route runs: pass it to the fallback as an `HttpError` rather than answer it.

`TestEngine` in `@kiotajs/testing` (`packages/testing/src/engine.ts`) is a complete in-memory engine, about 350 lines
with its `TestExchange`, and `packages/express/src/engine.ts` and `packages/fastify/src/engine.ts` are full
ones on real servers.

## Helpers

`@kiotajs/core/engine` also has the core's own request plumbing, for an engine or a test tool that does part of the
app's work itself:

- `matchPath(route, path)` matches a request path against a route's path, returning the decoded parameters or
  `undefined`, and throwing a `URIError` for a malformed escape. `TestEngine` routes with it.
- `parsePath(text)` reads a route path into what an engine's `route` gets as `route.path`: `text`, `encoded` (as a request's URL has it, for a router that compares URLs as they come), and `segments`, each
  a `literal`, a `param` or a last `wildcard`. The app has checked the path by then, so an engine whose router has
  another syntax writes its own from the segments.
- `isJsonType(contentType)` tells whether a `Content-Type` header says JSON (`application/json`, `text/json` or any
  `+json` type), so every engine parses the same bodies.
- `createCall(source, { scope, log, input? })` builds a `Call` the way the app builds one, from the reading half of
  an exchange (`request`, `response`, `readRequest`, `readBody`, and optionally `readRawBody` and `signal`), and
  returns it with `headers()`, what its `setHeader` and `appendHeader` gave. `testCall` is made with it, so a unit test's call behaves as a
  request's.

For an engine on a `node:http` server, it has what `ExpressEngine` and `FastifyEngine` share:

| Helper                                                   | What it does                                                                                                                                                                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new ServerConnections(server)`                          | Follows a server's connections, for `stop`: make it before the server listens, call `track(request, response)` for each request before anything answers it, and `stop(timeout)` closes idle and unused connections, waits for the others, then cuts them. |
| `requestView(request, { path, params, url? })`           | The `RequestView` that `readRequest` returns, its `query` and `headers` made when first read.                                                                                                                                                             |
| `hasBody(request)`                                       | Whether the request has a body, by its headers.                                                                                                                                                                                                           |
| `asBuffer(body)`, `asStream(body)`                       | A reply's body as a `Buffer`, if it is bytes, or as a Node.js stream, if it is a stream or a `Blob`; otherwise `undefined`.                                                                                                                               |
| `discardStream(stream)`                                  | Destroys a stream that won't be sent, whatever error it has.                                                                                                                                                                                              |
| `responseFinished(response)`, `responseSignal(response)` | The exchange's `finished()` and `signal()`.                                                                                                                                                                                                               |
| `toHttpError(error)`, `toClientHttpError(error)`         | An error a server's middleware or plugins threw, as the `HttpError` to answer it with: the second only when it is the client's, with a `4xx` `status` or `statusCode`, and `undefined` otherwise.                                                         |

## Checking an engine

`engineChecks` in `@kiotajs/testing` turns the rules above into checks to run with your test runner: routing (its order, `HEAD` and
malformed paths included) and the fallback, JSON types and others, malformed and unread bodies, streams, repeated headers, and the exchange's `readRequest`, `readBody`, `respond`, `headersSent`, `statusCode`, `finished` and `signal`,
errors the app leaves to the engine, and `stop` (after a failed start, waiting for requests in flight, and closing them after `timeout`). Each
check starts an application on a new engine from `create` and stops it. `ExpressEngine`, `FastifyEngine` and `TestEngine` pass them all.

```ts no-run
import { describe, it } from 'vitest';
import { ExpressEngine } from '@kiotajs/express';
import { engineChecks } from '@kiotajs/testing';

describe('ExpressEngine', () => {
  for (const check of engineChecks({ create: () => new ExpressEngine() })) {
    it(check.name, check.run);
  }
});
```

The checks send requests with `fetch` to the address `start` resolves to. For an engine that serves no socket, pass
`send(engine, address, request)`, which sends `{ method, path, headers?, json? }` its own way and resolves to
`{ status, headers, body }` (the body parsed when it is JSON); `TestEngine` is handled without it. A failing check
throws a `EngineCheckError` that names what differed.

## Types

| Type                                            | Description                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `HttpEngine<Req, Res>`                          | What an engine implements: the first table above.                                          |
| `EngineExchange<Req, Res>`                      | One request as the engine hands it to the app: the second table above.                     |
| `EngineRoute<Req, Res, Options>`                | `{ method, path, options?, handle(exchange) }`, a route as the engine receives it.         |
| `EngineOptionsOf<E>`                            | What a route's `engine` option holds for engine `E`.                                       |
| `RequestOf<E>`, `ResponseOf<E>`                 | The request and response objects of engine `E`, such as Express's for an `ExpressEngine`.  |
| `RequestView`                                   | `{ method, path, params, query, headers }`, what `readRequest` returns.                    |
| `CallSource`, `CreateCallOptions`, `EngineCall` | What `createCall` reads, its options, and what it returns: `{ call, headers }`.            |
| `HttpMethod`                                    | `'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'`                   |
| `Reply`                                         | `{ status, body, headers }`: a response, as `respond` receives it. `reply(...)` makes one. |
| `ListenOptions`                                 | `{ port?, host? }`, for `start`; `port` defaults to `0`, any free port.                    |
| `EngineStartOptions`                            | `ListenOptions` and `log`, the application's `Logger`: what `start` receives.              |
| `StopOptions`                                   | `{ timeout? }`, for `stop`: milliseconds to wait for requests in flight.                   |
| `ListenAddress`                                 | `{ host, port, secure? }`, where the engine listens, as its `start` resolves.              |
| `ApplicationAddress`                            | `{ host, port, url }`, as `app.start` resolves and `onReady` hooks get it, with its URL.   |
| `EngineHarness`, `EngineCheck`                  | `{ create, send? }` for `engineChecks`, and `{ name, run }`, one check it returns.         |
| `EngineCheckRequest`, `EngineCheckResponse`     | What a harness's `send` receives and resolves to.                                          |
| `EngineCheckError`                              | Thrown by a check the engine fails.                                                        |
