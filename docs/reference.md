# Application API

> **Packages:** `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/testing`

The tables cover what an app author writes. Every export has its own documentation in the source, and [Writing an
engine](engines.md) covers `HttpEngine` and the types around it.

## `new Application(engine, options?)`

| Option        | Type            | Default                               | Description                                                                         |
| ------------- | --------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| `container`   | `Container`     | a new container                       | The container to use. The application disposes it on stop.                          |
| `stopTimeout` | `number`        | none (wait)                           | Milliseconds `stop` waits for requests in flight before closing their connections.  |
| `config`      | `ConfigSources` | `process.env`                         | Where `app.config` reads configuration from: one source, or a list merged in order. |
| `log`         | `Logger`        | `console`, quiet when `NODE_ENV=test` | Where the app and engine report; `app.log`, and `Log` in the container.             |

## `Application<Req, Res>`

| Member                                         | Returns                  | Description                                                                                                                                                   |
| ---------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `container`                                    | `Container`              | The app's container: register services here.                                                                                                                  |
| `engine`                                       | `HttpEngine<Req, Res>`   | The engine serving the app.                                                                                                                                   |
| `log`                                          | `Logger`                 | The app's logger, also in the container as `Log`.                                                                                                             |
| `install(module)`                              | `this`                   | Run a module.                                                                                                                                                 |
| `route(method, path, handler, options?)`       | `this`                   | Add a route; `handler` is a function, a `RequestHandler` or `service(key)`. `options`: `intercept`, input (`body`, `query`, `params`), documentation.         |
| `get`, `post`, `put`, `patch`, `delete`        | `this`                   | `route` for that method.                                                                                                                                      |
| `group(prefix, options?, define)`              | `this`                   | Add routes under a prefix, with interceptors of their own; `options` passes tags, responses and more on to its routes.                                        |
| `routes()`                                     | `RouteInfo[]`            | The routes added so far: method, full path, declared input and documentation.                                                                                 |
| `prefix`                                       | `''`                     | The path prefix of the routes (a group's is its full prefix).                                                                                                 |
| `intercept(interceptor)`                       | `this`                   | Wrap every handler, and the 404 for unmatched requests; the first added is outermost.                                                                         |
| `exception(type, handler)`                     | `this`                   | Answer errors of `type` (and subclasses) with `handler`, or with an error status (`exception(type, 404)`); the most specific wins.                            |
| `onResponse(hook)`                             | `this`                   | Run `hook(call, { status, error?, duration })` once each request is answered.                                                                                 |
| `config(key)`, `config(key, schema, options?)` | `this`                   | Read and check configuration on start, and register it, frozen, under a `ConfigKey`, or under `key` with `schema`; `options.section` reads one top-level key. |
| `onStart(hook)`                                | `this`                   | Run `hook` on start, before the engine listens.                                                                                                               |
| `onReady(hook)`                                | `this`                   | Run `hook(address)` once the engine listens.                                                                                                                  |
| `onStopping(hook)`                             | `this`                   | Run `hook` as stop begins, before the engine stops (requests are still served).                                                                               |
| `onStop(hook)`                                 | `this`                   | Run `hook` on stop, after the engine stops and before the container is disposed.                                                                              |
| `start(options?)`                              | `Promise<EngineAddress>` | Validate, route, listen (`{ port?, host? }`, port `0` by default), then run ready hooks; on failure stop and rethrow. Once only.                              |
| `stop(options?)`                               | `Promise<void>`          | Run stopping hooks, stop the engine, then dispose the container. `options.timeout` overrides `stopTimeout`. Idempotent; retries if the engine failed.         |
| `[Symbol.asyncDispose]()`                      | `Promise<void>`          | Same as `stop()`, for `await using`.                                                                                                                          |

## `new ExpressEngine(options?)`

| Option | Type      | Default                         | Description                                  |
| ------ | --------- | ------------------------------- | -------------------------------------------- |
| `app`  | `Express` | `express().use(express.json())` | The Express app to serve the application on. |

`ExpressEngine` also has `app`, the Express app. `ExpressRequest` and `ExpressResponse` are the tokens for the current
request and response, and `ExpressModule` is `Module<express.Request, express.Response>`.

## Types and helpers

| Name                                     | Description                                                                                                                                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Call<Req, Res, P>`                      | `{ method, path, params, query, headers, param(name, schema?), parseQuery(schema), receive(schema), scope, request, response }`: one request, as handlers and interceptors see it; `P` types `params`.                       |
| `RouteOptions`, `RouteInput`, `RouteDoc` | A route's options: `intercept`; input schemas `{ body?, query?, params? }`, checked before the handler; documentation `{ summary?, description?, tags?, operationId?, deprecated?, hidden?, responses?, extensions? }`.      |
| `GroupOptions`, `RouteInfo`              | What a group passes on to its routes; a route as `app.routes()` lists it.                                                                                                                                                    |
| `ResponseDoc`, `RouteResponses`          | One documented response (a schema, or `{ description?, schema?, contentType?, headers? }`); responses by status.                                                                                                             |
| `PathParams<Path>`                       | The parameters a route path declares: `{ readonly id: string }` for `/users/:id`; optional inside braces.                                                                                                                    |
| `ParamName<P>`                           | The names `call.param` takes: those of `P`, or any string for a route whose path isn't known.                                                                                                                                |
| `RequestView`                            | `{ method, path, params, query, headers }`: the request in web-standard types, as every engine reports it.                                                                                                                   |
| `RequestHandler<Req, Res>`               | `{ handle(call) }`: handles a request; what it returns is the response. What `next` is.                                                                                                                                      |
| `Interceptor<Req, Res>`                  | `{ intercept(call, next) }`: wraps handlers; `next` is a `RequestHandler`.                                                                                                                                                   |
| `HandlerFunction`, `InterceptorFunction` | `(call) => unknown` and `(call, next) => unknown`: the two as functions.                                                                                                                                                     |
| `service(key)`                           | A handler or interceptor resolved from each request's scope under `key`.                                                                                                                                                     |
| `Module<Req, Res>`                       | `(app) => void`, where `app` is an `ApplicationSetup`: registers a feature's services, routes and interceptors.                                                                                                              |
| `reply(status, body?, headers?)`         | A response with a status and headers, on any engine.                                                                                                                                                                         |
| `responded`                              | Returned by a handler that responds itself later through `call.response`: nothing is sent for it.                                                                                                                            |
| `HttpError`                              | `new HttpError(status, detail?, { title?, extensions?, cause?, headers? })`, answered as Problem Details.                                                                                                                    |
| `Schema<T>`, `ValidationIssue`           | A Standard Schema, or `(value: unknown) => T`, for `call.receive`, `call.param`, `call.parseQuery` and config; `{ message, path }`, one problem it found.                                                                    |
| `ExceptionHandler<E, Req, Res>`          | `(error, call) => unknown`: turns an error into a response.                                                                                                                                                                  |
| `Logger`, `Log`                          | `{ debug, info, warn, error }`, each `(message, ...data) => void`; the container key the app's logger is under.                                                                                                              |
| `ReadyHook`                              | `(address) => unknown`: for `onReady`.                                                                                                                                                                                       |
| `ResponseHook<Req, Res>`, `ResponseInfo` | `(call, info) => unknown` and `{ status, error?, duration }`: for `onResponse`.                                                                                                                                              |
| `testClient(app, options?)`              | Start `app` on a free local port (`options.host`, `127.0.0.1` by default), sending `options.headers` with every request; resolves to a client.                                                                               |
| `testCall(options?)`                     | A `Call` for unit tests: `{ method?, path?, params?, query?, headers?, body?, request?, response?, container? }`.                                                                                                            |
| `TestEngine`                             | An in-memory engine: `call(method, path, { body?, headers? })` and `get`, `post`... resolve to `{ sent, status, headers, body }`.                                                                                            |
| `readConfig(schema, options?)`           | Check `options.from` (by default `process.env`; a list is merged), or its `options.section`, against `schema` or a `ConfigKey` and return the typed configuration, frozen, or throw a `ConfigError`.                         |
| `ConfigKey<T>`                           | `new ConfigKey(description, schema, { section? })`: a `Token` typed from `schema` that carries it, for `app.config(key)` and `readConfig(key)`.                                                                              |
| `mergeConfig(sources)`                   | Merge configuration sources in order: plain objects key by key, anything else replaced by the later value, `undefined` ignored.                                                                                              |
| `validateBody(body, schema)`             | Check `body` against `schema` as `call.receive` does: the typed value, or an `HttpError` 400 listing each issue under `errors`.                                                                                              |
| `readParam(view, name, schema?)`         | Read the path parameter `name` of a `RequestView` as `call.param` does, with the same 400 for a missing or invalid one.                                                                                                      |
| `readQuery(view, schema)`                | Check the query string of a `RequestView` as `call.parseQuery` does, with the same 400 for an invalid one.                                                                                                                   |
| `addressUrl(address)`                    | An `EngineAddress` as a URL, such as `http://127.0.0.1:3000` (IPv6 hosts in brackets), for logs or requests.                                                                                                                 |
| `ConfigError`                            | Thrown for invalid configuration: `issues` lists each `{ message, path, key? }`, and the message lists them too.                                                                                                             |
| `ApplicationError`                       | Thrown when the app is misused: changed after start, started twice, `next.handle` called twice, a bad route target, a route added twice or hidden by an earlier one, a missing service, or two handlers for one error class. |

The container's API is in [Container API](di/reference.md).
