# kiota documentation

kiota is a minimalist framework for HTTP applications in Node.js and TypeScript: a dependency injection container, an
`Application` that gives each request its own scope, and engines that serve it on a real server. Start with [Creating a
project](getting-started.md), then read the pages in the order below, or jump to the one you need.

Every TypeScript example in these pages is type-checked, and run unless it is marked `no-run`, by `test/docs.test.ts`,
so the examples stay true to the code.

## Getting started

- [Overview](overview.md): the ideas kiota is built from, and the path of a request.
- [Why kiota?](why-kiota.md): what kiota is for, what it leaves out, and when to choose something else.
- [Creating a project](getting-started.md): install the packages, write a first application, run it and test it.
- [Application structure](application-structure.md): a complete feature, laid out in files, from repository to test.

## Developing applications

- [Creating a server](application.md): `Application`, its options, and the engine that serves it.
- [Express engine](express.md): serving an application with Express 5.
- [Fastify engine](fastify.md): serving an application with Fastify 5.
- [Node engine](node.md): serving an application with the HTTP server of Node.js alone.
- [Modules and plugins](modules.md): splitting an application into features.
- [Configuration](configuration.md): typed, validated settings from the environment.
- [Lifecycle](lifecycle.md): starting, stopping, graceful shutdown and lifecycle hooks.
- [Logging](logging.md): the application's logger.
- [Dependency injection](di/README.md): the container every application is built on.
  - [Registering services](di/registration.md)
  - [Resolving services](di/resolution.md): lifetimes and scopes.
  - [Disposal](di/disposal.md)
  - [Building and errors](di/building.md)
  - [Testing with the container](di/testing.md)
  - [Patterns and pitfalls](di/patterns.md)

## Routing

- [Routing](routing.md): routes, paths and groups.
- [Handlers as services](handlers.md): handlers resolved from the container, choosing their lifetime, and what `start`
  checks.
- [Interceptors](interceptors.md): code that wraps handlers, for every route, a group or one route.

## Requests and responses

- [Requests](requests.md): reading the method, path, parameters, query, headers and body.
- [Responses](responses.md): what a handler returns, `reply`, responding yourself, and response hooks.
- [Handling errors](errors.md): `HttpError`, Problem Details and exception handlers.
- [OpenAPI](openapi.md): an OpenAPI 3.1 document from the routes' schemas, with `@kiotajs/openapi`.

## Testing

- [Testing](testing.md): `testClient`, `TestEngine` and `testCall`.

## Recipes

- [Recipes](recipes.md): one transaction across several services, CORS, security headers, access logs and a readiness
  check.

## Extending kiota

- [Writing an engine](engines.md): serving an application on another server, and checking the engine.

## Reference

- [Application API](reference.md)
- [Container API](di/reference.md)
