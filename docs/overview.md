# Overview

> **Package:** `@kiotajs/core`

kiota is built from a handful of ideas. This page explains each one, then follows a request from the moment it arrives
to the moment its scope closes. Every other page builds on these terms. To write code first, start with [Creating a
project](getting-started.md).

## The parts

**Application.** `new Application(engine)` is the app: it holds the routes, the interceptors, the error mappings and
the hooks, and owns a [container](di/README.md) (`app.container`). It is configured first, then started once and
stopped once (see [Lifecycle](lifecycle.md)).

**Engine.** The application doesn't serve HTTP itself. An engine does: `ExpressEngine` serves it with Express 5,
`FastifyEngine` with Fastify 5, `NodeEngine` with the server of Node.js alone, and `TestEngine` in memory for tests. An
engine only moves requests and responses: the application decides what they mean, so it behaves the same on any of them
(see [Writing an engine](engines.md)).

**Container and scope.** The container builds your services and hands each one the services it needs. A service is a
singleton (one for the app), scoped (one per request) or transient (a new one each time). Each request gets a scope of
its own, which holds that request's scoped services and closes them when the request ends (see [Resolving
services](di/resolution.md)).

**Call.** A handler receives the request as a `Call`. It reads the method, path, parameters, query, headers and body
the same way on every engine, checks parameters and bodies against a schema, and holds the request's `scope` and the
engine's own request and response (see [Requests](requests.md)).

**Handler.** A route's handler answers a request. It is a function of the call, or an object with a `handle(call)`
method, which can be a service resolved from the request's scope with `service(key)`. **What it returns is the
response** (see [Responses](responses.md) and [Handlers as services](handlers.md)).

**Interceptor.** An interceptor runs around handlers, as `intercept(call, next)`: it can read or change the call, answer
without the handler, or change the response. Interceptors apply to every route, to a group of routes, or to one route
(see [Interceptors](interceptors.md)).

**Errors.** A handler, an interceptor or a service throws to fail a request. An `HttpError` is sent as Problem Details,
and `app.exception(ErrorClass, handler)` maps your own errors to responses, so services never deal in HTTP (see
[Handling errors](errors.md)).

**Module.** A module is a function that receives the application and registers one feature: its services, routes,
interceptors and hooks. A plugin is a function that takes settings and returns a module. There are no decorators and no
metadata (see [Modules and plugins](modules.md)).

## The path of a request

1. The engine receives the request and hands it to the application, which finds its route. A request no route matches
   goes the same way, with a `404` `HttpError` in place of the handler.
2. The application opens a scope for the request, holding the engine's request and response.
3. The interceptors run, outermost first: the application's, then each enclosing group's, then the route's own.
4. The input the route declares (its `params`, `query` and `body` schemas) is checked, answering `400` if it is
   invalid. Then the handler runs. If it is a service, it is resolved from the request's scope.
5. What the handler returns travels back out through the interceptors, which can change it.
6. If anything threw, the matching exception handler answers it, or an `HttpError` becomes Problem Details. Any other
   error is logged, and answered with a `500` unless an error handler of the engine's framework answers it.
7. The application turns the value into a status, headers and a body, which the engine sends: JSON, text or bytes, or
   `204 No Content` for nothing. A handler that responded itself through the engine's response (returning `respondsItself` when it does so later) has nothing sent for it.
8. Once the response is complete, or the client went away, the [response hooks](responses.md#response-hooks) run, and
   the scope closes, disposing the request's scoped services, such as a transaction.

## Where to go next

- [Creating a project](getting-started.md) builds a first application step by step.
- [Application structure](application-structure.md) puts every part together in one feature.
