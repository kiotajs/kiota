# Writing an engine

> **Packages:** `@kiotajs/core/engine` for the `HttpEngine` interface, `@kiotajs/core/node` for the parts of an engine on
> a `node:http` server, `@kiotajs/testing/engine` for `engineChecks`

An `Application` doesn't serve HTTP itself: an engine does, through the `HttpEngine` interface. This page is for writing
one, on another server than those of [`NodeEngine`](node.md), [`ExpressEngine`](express.md) and
[`FastifyEngine`](fastify.md). To build an app, start with [Creating a project](getting-started.md) instead.

**The application decides what a request means; an engine only moves it.** The application matches the route, reads the
body and checks its size and type, answers `404`, `405` and `OPTIONS`, turns errors into Problem Details, and encodes
each response to its status, headers and bytes. So an engine has no rules of its own, and an application behaves the same
on each.

## The engine

An engine implements `HttpEngine`:

| Member                      | What it does                                                                                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requestKey`, `responseKey` | The keys of the server's own request and response objects, for the scope of each request: `new Token<IncomingMessage>('node:http.Request')`.                                                                                                   |
| `start(app, options)`       | Listen on `options.port` and `options.host`, give each request to `app`, and resolve to `{ host, port }`, with `secure: true` for HTTPS.                                                                                                       |
| `stop(options?)`            | Stop listening, close keep-alive connections as their requests end, and resolve once requests in flight are done; after `options.timeout` ms, close their connections. Called after a start that failed too, to release what the engine holds. |

`app` is an `HttpApp`: the application, as its engine sees it.

| Member                              | What it does                                                                                                                                                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handle(exchange, match?)`          | Answers a request, from its interceptors to its response hooks. Rejects with an error nothing in the application answered.                                                                                                              |
| `fail(exchange, error)`             | Ends a request with such an error: Problem Details with the error's own error status, or `500`; or a cut connection, when the response had begun. Logs it unless it is the client's. Never rejects.                                     |
| `match(method, url)`                | Whether a route answers a request: its path `params`, or `undefined`. For a server with routes of its own, which can answer the request then. Give what it returns to `handle`, which looks for the route otherwise.                    |
| `handleUnmatched(exchange, error?)` | Answers a request without a route, even when one matches it: with `error`, one the server had with it, as if a handler threw it, or else a `404`, a `405` or the answer to `OPTIONS`. For what the server's own routes left or refused. |

An engine on a server without routes or error handling of its own needs only the first two. This is all that `NodeEngine`
does with a request:

```ts no-run
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HttpApp } from '@kiotajs/core/engine';
import { NodeExchange } from '@kiotajs/core/node';

function serve(
  app: HttpApp,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const exchange = new NodeExchange(request, response);
  app.handle(exchange).catch((error: unknown) => app.fail(exchange, error));
}
```

One on a framework puts the framework's error handling between the two, as `ExpressEngine` and `FastifyEngine` do.

## The exchange

For each request, the engine makes an `HttpExchange`: the request as it came, and a way to send the response the
application decided on. A class suits it, with getters for what most requests never ask for:

| Member                | What it is                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request`, `response` | The server's own objects, which the scope holds under `requestKey` and `responseKey`.                                                                                                                                                                                                                                                                                          |
| `method`, `url`       | The method in capitals, and the URL as it came, such as `/users/7?page=2`.                                                                                                                                                                                                                                                                                                     |
| `connection`          | `{ address, secure }`: the IP address at the other end of the connection, and whether it is encrypted, for `call.client`. Leave the `X-Forwarded-*` headers to the application. Read at most once.                                                                                                                                                                             |
| `headers`             | The request's `Headers`. Read at most once.                                                                                                                                                                                                                                                                                                                                    |
| `requestHeader(name)` | Optional. One header of the request, by its lower-case name, or `undefined`. The application checks a body's type with it, so that a request whose handler reads no header needs no `Headers`.                                                                                                                                                                                 |
| `body`                | The body, unread, as a `BodySource` (below), or `undefined` for a request without one.                                                                                                                                                                                                                                                                                         |
| `signal`              | An `AbortSignal` that aborts (reason: an `AbortError`) when the connection closes before the response is complete, for `call.signal`. Read at most once.                                                                                                                                                                                                                       |
| `status`              | The response's status so far: 200 unless something set another.                                                                                                                                                                                                                                                                                                                |
| `headersSent`         | Whether the response has begun, so that it is too late to answer otherwise.                                                                                                                                                                                                                                                                                                    |
| `header(name)`        | A header the response has already, such as one the server's middleware set.                                                                                                                                                                                                                                                                                                    |
| `send(response)`      | Send an `EncodedResponse`: its `status`, its `headers` (by lower-case name; an array is one line for each value), and its `body`, which is text, bytes, a readable stream, a `Blob` or none. Send a stream's headers with its first chunk, reject when it fails, before then or later, and resolve once it is sent. When the client goes away, destroy the stream and resolve. |
| `finished()`          | Resolve once the response is complete or its connection closed, at once after either.                                                                                                                                                                                                                                                                                          |
| `cut()`               | Close the connection of a response that began and can't be completed. Do nothing and return `false` when it is complete.                                                                                                                                                                                                                                                       |

A `BodySource` says where the body's bytes are. The application reads them when a handler or a schema first asks, so read
nothing before then: a request an interceptor refuses, or that no route matches, never has its body read.

| Member    | What it is                                                                                                                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bytes`   | The body's bytes, a chunk at a time, or `undefined` when something else read them. The application stops reading a body that is too large, and answers it, so the connection must stay usable then. |
| `parsed`  | What the server's middleware or plugins made of the body, such as a form's fields: the application takes it as the body's value. `undefined` when they left it alone.                               |
| `decoded` | Whether the server decoded `bytes`, as one that unzips does: then they aren't the ones the client sent, and the body's `content-encoding` is no reason to refuse it.                                |

The application waits for `finished()` before it runs `onResponse` hooks and disposes the request's scope, so a handler
that responds itself later (a stream, a callback) keeps its scoped services, and the hooks see the final status. Resolve
on the connection closing too, so that a client that goes away doesn't hold the scope open.

## On a `node:http` server

`@kiotajs/core/node` has [`NodeEngine`](node.md), and the parts it is made of, for any engine on a `node:http` server:

| Name                                                                                                            | What it does                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NodeExchange`                                                                                                  | The exchange for an `IncomingMessage` and a `ServerResponse`. Extend it for a framework that adds to them, as `ExpressEngine` does for the body its middleware parsed.                                                                                   |
| `new NodeServer(createServer?)`                                                                                 | A server that starts and stops as an engine must: `listen(listener, options)`, `stop(timeout?)`, and `server` while it listens.                                                                                                                          |
| `new ServerConnections(server)`                                                                                 | Only the stopping, for a server something else makes: make it before the server listens, call `track(request, response)` for each request before anything answers it, and `stop(timeout)` closes idle connections, waits for the others, then cuts them. |
| `requestConnection(request)`, `requestHeaders(request)`, `requestHeader(request, name)`, `requestBody(request)` | The exchange's `connection`, `headers`, `requestHeader(name)` and `body`.                                                                                                                                                                                |
| `responseFinished(response)`, `responseSignal(response)`                                                        | The exchange's `finished()` and `signal`.                                                                                                                                                                                                                |
| `asStream(body)`, `discardStream(stream)`                                                                       | A stream or a `Blob` as a Node.js stream; destroy one that won't be sent, whatever error it has.                                                                                                                                                         |

## Checking an engine

`engineChecks`, in `@kiotajs/testing/engine`, turns the rules above into checks to run with your test runner: that the
engine hands over each request as it came, sends what the application decided, tells it how the response went, and
stops as asked, with nothing in the server under it getting in between. Each check starts an application on a new engine
from `create` and stops it. `NodeEngine`, `ExpressEngine`, `FastifyEngine` and `TestEngine` pass them all.

```ts no-run
import { describe, it } from 'vitest';
import { NodeEngine } from '@kiotajs/core/node';
import { engineChecks } from '@kiotajs/testing/engine';

describe('NodeEngine', () => {
  for (const check of engineChecks({ create: () => new NodeEngine() })) {
    it(check.name, check.run);
  }
});
```

The checks send requests with `fetch` to the address `start` resolves to. For an engine that serves no socket, pass
`send(engine, address, request)`, which sends `{ method, path, headers?, json?, body?, signal? }` its own way and
resolves to `{ status, headers, body }` (the body parsed when it is JSON); `TestEngine` is handled without it. A failing
check throws an `EngineCheckError` that names what differed.

`TestEngine` (`packages/testing/src/engine.ts`) is an engine without a server, `NodeEngine` (`packages/core/src/node`)
the smallest on one, and `packages/express` and `packages/fastify` have those on a framework.

## Errors of the server's own

`toClientHttpError(error)`, in `@kiotajs/core/engine`, gives an error a server's middleware or plugins threw as the
`HttpError` to answer it with, when it is the client's: one with a `4xx` `status` or `statusCode`. Otherwise
`undefined`.

## Types

| Type                                        | Description                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `HttpEngine`, `HttpApp`, `HttpMatch`        | What an engine implements, what it gives requests to, and what its `match` returns.  |
| `HttpExchange`, `BodySource`                | One request as the engine hands it over, and its body.                               |
| `HttpConnection`                            | `{ address, secure }`, an exchange's `connection`.                                   |
| `EncodedResponse`, `BodyStream`             | `{ status, headers, body }`, as `send` gets it; a body that is a stream or a `Blob`. |
| `ListenOptions`                             | `{ port?, host? }`, for `start`; `port` defaults to `0`, any free port.              |
| `StopOptions`                               | `{ timeout? }`, for `stop`: milliseconds to wait for requests in flight.             |
| `ListenAddress`                             | `{ host, port, secure? }`, where the engine listens, as its `start` resolves.        |
| `HttpMethod`                                | `'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'`             |
| `EngineHarness`, `EngineCheck`              | `{ create, send? }` for `engineChecks`, and `{ name, run }`, one check it returns.   |
| `EngineCheckRequest`, `EngineCheckResponse` | What a harness's `send` receives and resolves to.                                    |
| `EngineCheckError`                          | Thrown by a check the engine fails.                                                  |
