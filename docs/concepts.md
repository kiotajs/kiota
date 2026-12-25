# How kiota works

> **Package:** `@kiotajs/core`

kiota is built from a handful of ideas. This page names each one, follows a request through them, and says where the code
of an application goes. To write code first, start with [Creating a project](getting-started.md).

## The parts

- **Application.** `new Application(engine)` holds the routes, interceptors, error mappings and hooks, and owns a
  container. It is [set up, then started once and stopped once](lifecycle.md).
- **Engine.** What serves the application: with [Express, Fastify or Node.js alone](application.md#choose-an-engine), or
  in memory for tests. An engine only moves requests and responses. The application decides what they mean, so it behaves
  the same on each.
- **Container and scope.** The [container](di/README.md) builds your services and gives each one the services it needs. A
  service is a singleton (one for the application), scoped (one per request) or transient (a new one each time). Each
  request has a scope, which holds its scoped services and closes them when the request ends.
- **Call.** One [request](requests.md), as your code sees it: its method, path, parameters, query, headers and body, what
  the route's schemas checked, and its scope.
- **Handler.** What answers a route: a function of the call, or [a class from the container](handlers.md). **What it
  returns is the [response](responses.md).**
- **Interceptor.** What [runs around handlers](interceptors.md), for every route, a group or one route. It can read or
  change the call, answer without the handler, or change the response.
- **Errors.** Code throws to fail a request. An `HttpError` is sent as Problem Details, and `app.exception` [maps your own
  errors](errors.md) to responses, so services know nothing of HTTP.
- **Module.** A function that takes the application and adds [one feature](modules.md): its services, routes, interceptors
  and hooks. There are no decorators and no metadata.

## The path of a request

1. The engine hands the request to the application, which finds its route. A request that no route matches goes the same
   way, with a `404` in place of the handler.
2. The application opens a scope for the request. It holds the call, and the engine's own request and response.
3. The interceptors run, outermost first: the application's, then each enclosing group's, then the route's own.
4. The route's schemas check the parameters, the query and the body, and answer `400` when one refuses its input.
5. The handler runs, resolved from the scope if it is a service. What it returns is checked against the route's response
   schemas, and goes back out through the interceptors.
6. If anything threw, the exception handler for the error answers it, or an `HttpError` becomes Problem Details. Any other
   error is logged, and answered with a `500`.
7. The application turns the value into a status, headers and a body, which the engine sends.
8. Once the response is complete, or the client went away, the [response hooks](responses.md#response-hooks) run, and the
   scope closes, with the request's transaction or whatever else it held.

## Where the code goes

kiota leaves the layout to you. One folder for each feature suits it, with a [module](modules.md) that wires the feature:
it registers the services, says how long each one lives, and adds the routes. The rest is plain classes, which a unit
test can build by hand.

```text
src/
  main.ts           reads the port, starts the application, stops it on a signal
  app.ts            creates the application and installs the modules
  loans/
    loans.ts        the rules and the storage, with no knowledge of HTTP
    module.ts       the wiring: services, schemas, routes and errors
test/
  loans.test.ts     the feature, through real requests
```

The [library example](../examples/library/README.md) is a whole application laid out this way, with a database,
configuration, members who sign in, an OpenAPI document and tests.
