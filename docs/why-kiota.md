# Why kiota?

There are many ways to build an HTTP server in Node.js, and kiota is not the right one for every project. This page
says what kiota is for, what it leaves out, and when another choice serves you better.

## What kiota is for

kiota is for applications that have grown past a handful of routes: they have services with dependencies, state that
belongs to one request, such as a transaction or the current user, and tests that need to swap a service for a fake.
It gives them a structure without taking over:

- **Dependency injection without decorators.** Services are plain classes, registered in plain functions. There is no
  reflection metadata and no compiler setting to turn on, and every key is typed, so `get(Database)` returns a
  `Database`.
- **A scope per request.** Each request has its own scope, so a transaction or a request logger is built once for that
  request and closed when it ends, even when the handler fails.
- **Mistakes found at boot.** `start` checks the configuration, builds every singleton, and checks that every service a
  route names is registered. A route that an earlier one hides is refused as it is added. A broken wiring fails the
  deploy, not the first request.
- **Handlers you can test alone.** A handler is a function or a class of the call, so a unit test builds it with fakes
  and hands it a `testCall`. A whole feature runs in memory on `TestEngine`, without a port.
- **One schema for checks and documentation.** The schemas a route declares check its requests, type its handler and
  describe it in an [OpenAPI](openapi.md) document, so the three can't drift apart.
- **Your choice of tools.** Bring the validation library you like through Standard Schema, keep Express and its
  middleware or Fastify and its plugins, or do without either, and move between them by changing the engine, not the
  application, which behaves the same on each.
- **A small surface.** The core has no dependencies, and its whole API fits in two pages: the [Application
  API](reference.md) and the [Container API](di/reference.md).

## What kiota leaves out

kiota is young and deliberately small. It has no built-in:

- authentication, sessions, CORS, compression or static files: use Express middleware or Fastify plugins;
- WebSockets or server-sent events: a WebSocket library can use the engine's server (on [Express](express.md#the-http-server),
  [Fastify](fastify.md#the-http-server) or [Node.js](node.md#the-http-server)), and a route can return a stream of events;
- templating or HTML rendering;
- support for edge runtimes: it is built for Node.js 22.13 or later. Its tests also pass on Bun and Deno, through their
  Node.js compatibility, but they aren't supported runtimes yet.

It is also before 1.0, so a minor release may still change the API.

## When to choose something else

- **A few routes, or a small service.** Express, Fastify or Hono alone are less to learn, and kiota's container gains
  you little.
- **The most requests per second.** Fastify alone is built for throughput, with schema-compiled serialization. On any
  engine, kiota's scope, interceptors and schema checks still run for each request, and it writes the JSON itself.
- **Many runtimes.** Hono runs on Node.js, Bun, Deno and edge platforms. kiota is built for Node.js, and only runs on
  Bun and Deno through their Node.js compatibility.
- **A stable, long-lived API today.** Choose a framework past 1.0.

If kiota fits, start with [Creating a project](getting-started.md).
