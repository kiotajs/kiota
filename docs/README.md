# kiota documentation

kiota is a typed, agent-ready HTTP framework for Node.js: a dependency injection container, an
`Application` that gives each request its own scope, and engines that serve it on a real server. Start with [Creating a
project](getting-started.md), then read the pages in the order below, or jump to the one you need.

The TypeScript examples in these pages are type-checked and run by `test/docs.test.ts`, so they stay true to the code.
One marked `no-run` is only type-checked, and the few marked `no-check` need files of your project, so they are neither.

## Getting started

- [Creating a project](getting-started.md): install the packages, write a first application, run it and test it.
- [How kiota works](concepts.md): the ideas it is built from, the path of a request, and where the code goes.
- [The library example](../examples/library/README.md): a whole application, with a database, sign-in and tests.
- [Coding agents](agents.md): set up an agent to write kiota code, and the guide it reads.

## Developing applications

- [Creating a server](application.md): `Application`, the engine that serves it, and the HTTP server under it.
  - [Node engine](node.md): the HTTP server of Node.js alone.
  - [Express engine](express.md): its middleware, bodies and error handlers.
  - [Fastify engine](fastify.md): its plugins, hooks and content types.
- [Modules and plugins](modules.md): splitting an application into features.
- [Configuration](configuration.md): typed, validated settings from the environment.
- [Lifecycle](lifecycle.md): starting, stopping, graceful shutdown and lifecycle hooks.
- [Logging](logging.md): the application's logger.
- [Dependency injection](di/README.md): the container every application is built on.
  - [Registering services](di/registration.md): keys, the ways to register, and async factories.
  - [Resolving services](di/resolution.md): lifetimes and scopes.
  - [Disposal](di/disposal.md): closing what the container created, newest first.
  - [Building and errors](di/building.md): finding wiring mistakes at startup, and the errors thrown.
  - [Testing with the container](di/testing.md): replacing services with fakes, and checking the wiring.

## Routing

- [Routing](routing.md): routes, paths and groups.
- [Handlers as services](handlers.md): handlers resolved from the container, choosing their lifetime, and what `start`
  checks.
- [Interceptors](interceptors.md): code that wraps handlers, for every route, a group or one route.

## Requests and responses

- [Requests](requests.md): reading the method, path, parameters, query, headers and body.
- [Responses](responses.md): what a handler returns, `reply`, responding yourself, and response hooks.
- [Handling errors](errors.md): `HttpError`, Problem Details and exception handlers.
- [OpenAPI](openapi.md): an OpenAPI 3.1 document from the routes' schemas, with `@kiotajs/openapi`, and a typed client
  from the document.

## Testing

- [Testing](testing.md): `testClient`, `TestEngine`, `testCall` and `testLogger`.

## Recipes

- [Recipes](recipes.md): one transaction across several services, CORS, security headers, access logs, request ids,
  traces and metrics by route, a readiness check, file uploads and webhooks.

## Extending kiota

- [Writing an engine](engines.md): serving an application on another server, and checking the engine.

## Reference

- [Application API](reference.md): the options and methods of `Application`, calls, replies and errors.
- [Container API](di/reference.md): the methods of `Container` and `Scope`.
