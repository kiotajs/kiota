# @kiotajs/openapi

## 0.17.1

### Patch Changes

- Updated dependencies [[`97aa1a1`](https://github.com/kiotajs/kiota/commit/97aa1a179f073ee169aa53c4f42458bed2814f49), [`e119f0e`](https://github.com/kiotajs/kiota/commit/e119f0e925e4162ba64f41217c7e2cba444c9e0a), [`d39c79a`](https://github.com/kiotajs/kiota/commit/d39c79a5f3317d321a61398469798fa3ad0856ba), [`b724b1c`](https://github.com/kiotajs/kiota/commit/b724b1cca74ca1e8f60da594a6d5d2afd52ea219), [`5403e6e`](https://github.com/kiotajs/kiota/commit/5403e6ecfebdf5bb3058c730d2d612fdfe2b732c)]:
  - @kiotajs/core@0.17.1

## 0.17.0

### Patch Changes

- Updated dependencies [[`a4c8b76`](https://github.com/kiotajs/kiota/commit/a4c8b76d3de77744b5af07e7c6e5a974f8d32c9c), [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c), [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c), [`3673492`](https://github.com/kiotajs/kiota/commit/3673492a0fe75aa737861e181e07c78c7fc784dd), [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c)]:
  - @kiotajs/core@0.17.0

## 0.16.1

### Patch Changes

- [#85](https://github.com/kiotajs/kiota/pull/85) [`94dc337`](https://github.com/kiotajs/kiota/commit/94dc337c36630dc9d5fe8f2453ff6a14e00f2839) Thanks [@augusito](https://github.com/augusito)! - The packages' READMEs show kiota's logo, an egg in a nest. Your code needs no change for this.
- Updated dependencies [[`94dc337`](https://github.com/kiotajs/kiota/commit/94dc337c36630dc9d5fe8f2453ff6a14e00f2839)]:
  - @kiotajs/core@0.16.1

## 0.16.0

### Minor Changes

- [#81](https://github.com/kiotajs/kiota/pull/81) [`6942eb7`](https://github.com/kiotajs/kiota/commit/6942eb7b05d2df3bf573adb59c5f90a659b34593) Thanks [@augusito](https://github.com/augusito)! - The documentation has a website, https://kiotajs.github.io/kiota/, which the packages now link to. It has a [guide for coding agents](https://kiotajs.github.io/kiota/agents) too, and every page as Markdown. Your code needs no change for this.

### Patch Changes

- Updated dependencies [[`6942eb7`](https://github.com/kiotajs/kiota/commit/6942eb7b05d2df3bf573adb59c5f90a659b34593)]:
  - @kiotajs/core@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [[`de3c395`](https://github.com/kiotajs/kiota/commit/de3c39553505e5622289134503130f9a36615df9)]:
  - @kiotajs/core@0.15.0

## 0.14.0

### Patch Changes

- [#75](https://github.com/kiotajs/kiota/pull/75) [`913f59c`](https://github.com/kiotajs/kiota/commit/913f59cb66025ece2ee60c1b26eed8c0558f0d38) Thanks [@augusito](https://github.com/augusito)! - Fix what a review of the whole source found:

  - On Fastify, a request whose handler rejected with `undefined` (`Promise.reject()`) was never answered, nor logged. It is a `500` now.
  - On Express, a handler that threw `undefined`, `null` or another falsy value, `'route'` or `'router'` passed the request on to later middleware, or a `404`, and nothing was logged. It is a `500` now.
  - On Fastify, response hooks get the error of a stream whose first chunk is an object.
  - `{ override: true }` is refused after `container.build()`, `app.start()` or `getAll()` too, as it was after `get()`.
  - An OpenAPI document gives a named string schema (`z.string().meta({ id })`) as `text/plain`, as it is sent, and describes routes whose paths differ only in parameter names as one path, with the first one's names.
  - `engineChecks` has a check that a thrown value that is no `Error` is reported.

- [#73](https://github.com/kiotajs/kiota/pull/73) [`d63eb93`](https://github.com/kiotajs/kiota/commit/d63eb9363de4120472ed13518c9b949773e4b13d) Thanks [@augusito](https://github.com/augusito)! - Tidy the internals and the doc comments. Nothing changes in how they behave.
- Updated dependencies [[`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`74f34b2`](https://github.com/kiotajs/kiota/commit/74f34b2c137d70a0dcbb12a5ed9792647bdebf37), [`4befc39`](https://github.com/kiotajs/kiota/commit/4befc394b01f1cc93afcc4f9b2e7d5a16fc6fc0e), [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`913f59c`](https://github.com/kiotajs/kiota/commit/913f59cb66025ece2ee60c1b26eed8c0558f0d38), [`d63eb93`](https://github.com/kiotajs/kiota/commit/d63eb9363de4120472ed13518c9b949773e4b13d), [`939d494`](https://github.com/kiotajs/kiota/commit/939d49436393c24136c91094395ede3f7bc5f36e)]:
  - @kiotajs/core@0.14.0

## 0.13.0

### Minor Changes

- [#67](https://github.com/kiotajs/kiota/pull/67) [`c2d9b85`](https://github.com/kiotajs/kiota/commit/c2d9b85fade65a3b160a1c04f9037aefa404b5f3) Thanks [@augusito](https://github.com/augusito)! - **The API is tidied for 1.0.** Options come before the handler, only `Application` knows its engine, loggers work as pino's do, and `start` finds wiring mistakes before it builds anything.

  To upgrade, move each route's options with the script below, in your project, which needs `typescript` installed. It lists the calls it isn't sure of. Then follow the table, and the compiler.

  ```sh
  curl -O https://raw.githubusercontent.com/kiotajs/kiota/4a1d063919ab3dc445d71ece5ff1d76e70f536b1/codemods/route-options.mjs
  node route-options.mjs src test
  ```

  | Before                                                                                | Now                                                                                                                         |
  | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
  | `app.get(path, handler, options)`, and `route`, `post`, `put`, `patch`, `delete`      | `app.get(path, options, handler)`                                                                                           |
  | `call.request`, `call.response`                                                       | `inject([ExpressRequestKey, ExpressResponseKey], (request, response, call) => ...)`, or `call.scope.get(ExpressRequestKey)` |
  | `Call<HttpEngine, { id: string }>`                                                    | `Call<{ params: { id: string } }>`                                                                                          |
  | `Call<HttpEngine, Params, { body: User }>`                                            | `Call<{ input: { body: User } }>`                                                                                           |
  | `Handler<ExpressEngine>`, `Interceptor<ExpressEngine>`, `ExceptionHandler<Err, E>`... | `Handler`, `Interceptor`, `ExceptionHandler<Err>`                                                                           |
  | `ExpressModule`, `Module<E>`, and `app.engine` in a module                            | `Module`. A module that needs the Express app takes it: `cors(engine.express)`                                              |
  | `ExpressRoutes<Prefix>`, `Routes<Prefix, E>`                                          | `RouteGroup<Prefix>`                                                                                                        |
  | `ExpressRequest`, `ExpressResponse`                                                   | `ExpressRequestKey`, `ExpressResponseKey`                                                                                   |
  | `Log`, `RequestLog`, `StopSignal`                                                     | `LoggerKey`, `RequestLoggerKey`, `StopSignalKey`                                                                            |
  | `TestEngineRequest`, `TestEngineResponse`                                             | `TestRequestKey`, `TestResponseKey`                                                                                         |
  | `log.info('Paid', { id })`                                                            | `log.info({ id }, 'Paid')`                                                                                                  |
  | `log.error('Paying failed:', error)`                                                  | `log.error({ err: error }, 'Paying failed')`                                                                                |
  | An adapter over pino                                                                  | The pino logger itself: `new Application(engine, { log: pino() })`                                                          |
  | `testLogger().entries[0].data`, a list                                                | `.fields`, an object, with an error under `err`                                                                             |
  | `testCall<ExpressEngine>({ request })`                                                | `call.scope.value(ExpressRequestKey, request)` on a `testCall()`                                                            |
  | `buildScoped: true`, of `Application` and `container.build`                           | Nothing: name what a scoped service needs, `factory(key, [Database], (db) => ...)`, and `build` checks it                   |
  | `createCall`, `parsePath`, `logLevels`, `RequestOf`... in `@kiotajs/core/engine`      | `testCall` to make a call, `RouteInfo.segments` for a parsed path                                                           |

  New:

  - `call.route` is the route that answers the request, as `app.routes()` lists it: `call.route?.path` labels a metric, and `call.route?.docs` tells an interceptor what the route says of itself. A route has its path in `segments` too.
  - `CallKey` is the key of the request's call in its scope, for scoped services.
  - `factory(key, deps, factory)` registers a factory that names what it needs, and gets it as arguments.
  - `container.build`, and so `start`, first follows the keys that classes, factories and aliases name, scoped ones included, without running any of your code. When one is missing, loops, or is scoped under a singleton, it stops there: no database is opened for an app that can't start.
  - The error for a singleton that needs a scoped service says which one to register as scoped.

### Patch Changes

- [#66](https://github.com/kiotajs/kiota/pull/66) [`d0d6cb2`](https://github.com/kiotajs/kiota/commit/d0d6cb230517fe1621bb841f5b6c68b15fb176c1) Thanks [@augusito](https://github.com/augusito)! - **An application behaves the same on every engine.** The core now matches routes, reads request bodies, answers `404`, `405` and `OPTIONS`, and encodes responses, which each engine did its own way before. An engine only moves requests and responses.

  New:

  - `NodeEngine`, from `@kiotajs/core/node`, serves an application with the HTTP server of Node.js alone: `new Application(new NodeEngine())`.
  - The `bodyLimit` option of `Application`, and of a route, sets the largest request body it reads: `{ bodyLimit: '10mb' }`. It is 1 MiB by default.
  - `TestEngine` answers as a server does: `405` and `OPTIONS`, body limits, content types, and bodies as a client reads them.

  Changed for an app on Express:

  - `new ExpressEngine({ bodyLimit })` is gone: use the application's `bodyLimit`. The default was 100 KB.
  - An `OPTIONS` request that nothing else answers gets a `204`, where Express sent a `200` with the methods as its body. Its `Allow` header stays.
  - A JSON body that is compressed (it has a `content-encoding`), or in a charset other than UTF-8, is a `415`. One with a `__proto__` or `constructor.prototype` key is a `400`. To accept them, parse the body with `middleware(express.json())`.
  - Responses have no `ETag`, and a conditional `GET` is no longer answered with a `304`. Express settings such as `json spaces`, `json replacer`, `etag` and `case sensitive routing` don't apply to what the application answers.
  - The first route added that matches a request answers it, whatever Express's routing settings say.
  - A status that isn't one of a response, such as `reply(999)`, throws, and so does an `HttpError` whose status isn't from 400 to 599.

  Changed for tests on `TestEngine`: a response's `headers` include the `content-type`, by lower-case name, and `body` is what a client reads: the value of JSON (a `Date` is a string), a string for text, and otherwise a `Uint8Array`. A request has a `url` in place of `path`, `params` and `query`, and `engine.routes` is gone (use `app.routes()`).

  Changed for engine authors: `HttpEngine` is now `requestKey`, `responseKey`, `start(app, options)` and `stop(options)`, and an engine gives `app.handle` an `HttpExchange` for each request. `EngineExchange`, `EngineRoute`, `EngineStartOptions`, `matchPath` and `isJsonType` are gone, the helpers for a `node:http` server are in `@kiotajs/core/node`, and `engineChecks` is in `@kiotajs/testing/engine`, with more checks. The app calls `stop` after a start that failed too. See [Writing an engine](https://github.com/kiotajs/kiota/blob/main/docs/engines.md).

- Updated dependencies [[`c2d9b85`](https://github.com/kiotajs/kiota/commit/c2d9b85fade65a3b160a1c04f9037aefa404b5f3), [`df4accd`](https://github.com/kiotajs/kiota/commit/df4accdc496015dd6f646b6c84ca86f22235da70), [`d0d6cb2`](https://github.com/kiotajs/kiota/commit/d0d6cb230517fe1621bb841f5b6c68b15fb176c1), [`98301f0`](https://github.com/kiotajs/kiota/commit/98301f08d35e54c1138da6dbf0346e1da86ae654), [`7327e46`](https://github.com/kiotajs/kiota/commit/7327e46d5425a779a9cdc5b73c131a7983c262f1), [`0e4fd1c`](https://github.com/kiotajs/kiota/commit/0e4fd1c747c15d3ad21529280f96888fd00fce01)]:
  - @kiotajs/core@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [[`9bedb75`](https://github.com/kiotajs/kiota/commit/9bedb7547a7ca83ed5344415c4e21a21c88b67b6)]:
  - @kiotajs/core@0.12.0

## 0.11.0

### Minor Changes

- [#56](https://github.com/kiotajs/kiota/pull/56) [`1e005b1`](https://github.com/kiotajs/kiota/commit/1e005b1da0fc64ac38248a69de506496d5d34ec7) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** clearer names. What they do is unchanged, and the old names are gone.

  | Before                                                          | Now                                                             |
  | --------------------------------------------------------------- | --------------------------------------------------------------- |
  | `new Application(engine, { checks: { scoped } })`               | `new Application(engine, { buildScoped })`                      |
  | `container.build({ scoped, scopeValues })`                      | `container.build({ buildScoped, scopeKeys })`                   |
  | `app.onStop`                                                    | `app.onStopped`                                                 |
  | a route's `intercept` option                                    | `interceptors`                                                  |
  | `call.rawBody()`                                                | `call.readRawBody()`                                            |
  | `responded`                                                     | `respondsItself`                                                |
  | `ContainerEvent.ms`                                             | `ContainerEvent.duration`                                       |
  | `RequestHandler`                                                | `Handler`                                                       |
  | `ResponseDoc`                                                   | `ResponseSpec`                                                  |
  | `RouteInput`                                                    | `RouteInputSchemas`                                             |
  | `ConfigOptions`                                                 | `ConfigKeyOptions`                                              |
  | `EngineAddress`                                                 | `ApplicationAddress`                                            |
  | `HttpEngine.request`, `HttpEngine.response`                     | `requestKey`, `responseKey`                                     |
  | `ConformanceRequest`, `ConformanceResponse`, `ConformanceError` | `EngineCheckRequest`, `EngineCheckResponse`, `EngineCheckError` |
  | `TestRequestInit`                                               | `TestClientRequestInit`                                         |

  The type `Constructor<T>` now means a class whose constructor takes any arguments; for one that takes none, write `Constructor<T, []>`. The type `ApplicationChecks` is gone with `checks`. The `intercept` methods of apps, groups and interceptors keep their name.

- [#55](https://github.com/kiotajs/kiota/pull/55) [`8ff1c37`](https://github.com/kiotajs/kiota/commit/8ff1c37531b0f2d7cd3a3493bef22bac4f968b9f) Thanks [@augusito](https://github.com/augusito)! - What a route declares is now what it does, and the server and shutdown are yours to control.

  **Breaking:**

  - A body is always sent through the schema its route's `responses` give for the status, so fields a `z.object` doesn't list no longer go out. A mismatch fails the request with `ResponseValidationError` by default (`onResponseMismatch: 'throw'`, which replaces the app's `responses` option); `'warn'` logs it and sends the body as it is. `'off'` is gone: leave a status's schema out to skip the check. The type `ResponseValidation` is now `ResponseMismatch`.
  - What an interceptor sends in place of the handler's value is checked too.
  - The `contentType` a response declares is sent. A JSON body with a declared error status is sent as `application/problem+json`, as it was documented, and OpenAPI documents a string as `text/plain`, as it was sent.
  - `stop` waits 10 seconds for requests in flight, not for ever. Set `stopTimeout`, or `Infinity` for no limit.
  - A function schema refuses a value by throwing the new `ValidationError` (or an `HttpError`). Any other error it throws is a `500`, not a `400` that shows its message. Configuration schemas may still throw any error.
  - A request body whose type isn't JSON, and that no middleware parsed, is answered with a `415`, not a `400`. Types that end in `+json` are parsed.
  - `TestEngine` and `testCall` give handlers the JSON form of `body`, as a server would: a `Date` arrives as a string. `engineChecks` has two more checks.

  **Added:**

  - `app.stopSignal`, and `StopSignal` in the container: a signal that aborts as the app stops, to end streams and long polls.
  - `ExpressEngine`: `createServer` (HTTPS, timeouts), `bodyLimit`, and `engine.server` while it listens. The address `start` gives says `https` for an HTTPS server.
  - `toList`, for a query parameter that may be given once or more.
  - `isJsonType` in `@kiotajs/core/engine`.

### Patch Changes

- Updated dependencies [[`c24f500`](https://github.com/kiotajs/kiota/commit/c24f5003c7a481c3982810089766c3171a6260c3), [`1e005b1`](https://github.com/kiotajs/kiota/commit/1e005b1da0fc64ac38248a69de506496d5d34ec7), [`8ff1c37`](https://github.com/kiotajs/kiota/commit/8ff1c37531b0f2d7cd3a3493bef22bac4f968b9f)]:
  - @kiotajs/core@0.11.0

## 0.10.0

### Minor Changes

- [#49](https://github.com/kiotajs/kiota/pull/49) [`d69d1b3`](https://github.com/kiotajs/kiota/commit/d69d1b31b76e2ecc7c4ed32275c88613bd65e13e) Thanks [@augusito](https://github.com/augusito)! - Breaking: what a route declares means the same on every engine, in every mode and in the OpenAPI document.

  **One path syntax.** A route path is made of literal segments, `:name` for a whole segment and a last `*name`. Any other, such as `/users{/:id}` or `/files/:name.json`, is refused when the route is added, on every engine. Add a route for each form of an optional path, and take a segment apart in the handler. `ExpressEngine` refuses an app with `case sensitive routing` or `strict routing` on.

  **Documentation goes under `docs`.** `{ summary: 'List orders', tags: ['orders'] }` is now `{ docs: { summary: 'List orders', tags: ['orders'] } }`, on routes and groups. `responses` stays beside `body`, `query` and `params`, since kiota checks it. The old place is refused with a message that says so. `app.routes()` lists `docs` the same way.

  **One rule for responses.** `responses: 'strip'` is gone: use `'warn'` in production. `'warn'` and `'throw'` send the same bytes, what the schema returns, so defaults and transforms are applied and unlisted fields dropped. A `ResponseValidationError` is now an ordinary error: exception handlers, a catch-all included, can answer it, and one nobody answers goes to the engine, so `TestEngine` rejects with it and Express sends a `500` that says nothing about your schemas.

  **`service(...)` handlers are checked too.** What a handler class returns must fit the route's `responses`, as for a function.

  **`toJsonSchema` is an option of `@kiotajs/openapi` only.** The app's option and `app.toJsonSchema` are gone, and `JsonSchema` and `JsonSchemaConverter` are exported from `@kiotajs/openapi`.

  For engine authors: `route.path` is parsed, `{ text, segments }`. `@kiotajs/core/engine` exports `parsePath`, and `matchPath` takes a parsed path; `isPlainPath` is gone. It also exports `logLevels`.

### Patch Changes

- [#52](https://github.com/kiotajs/kiota/pull/52) [`d0c585a`](https://github.com/kiotajs/kiota/commit/d0c585a1dfdf828fa631c320e312b9b80264329e) Thanks [@augusito](https://github.com/augusito)! - Fixes:

  - `app.stop()` on Express no longer waits for a connection that never sent a request, such as one a browser opens ahead of need.
  - A reply Express can't send, such as one with a `BigInt` or an invalid header, no longer leaves its status and headers (a `cache-control`, a cookie) on the `500` that answers instead.
  - A request refused after part of its body was read, by a handler or a `middleware()` interceptor, no longer blocks the next request on its connection.
  - A stream a handler returned, and an interceptor answered over, is closed.
  - `middleware()` no longer keeps a request open when the client left before the middleware ran: neither it nor the handler runs then.
  - `call.rawBody()` on Express gives a compressed body's bytes as they arrived, not decompressed.
  - A route path with text a URL encodes, such as `/café`, matches. For engine authors: a route's `path` has it as `encoded`, and `engineChecks` checks it.
  - Async services that need each other, started side by side with `Promise.all`, fail with a `CircularDependencyError` instead of waiting forever.
  - An app's own schema named `ProblemDetails` or `ValidationProblem` keeps its name in the OpenAPI document; kiota's gets a number.
  - `TestEngine` refuses a JSON body given as `rawBody` that is neither an object nor an array, as Express does.

- Updated dependencies [[`812161b`](https://github.com/kiotajs/kiota/commit/812161b1b98e60d5a4abc559f84cb05b527bd9a1), [`d69d1b3`](https://github.com/kiotajs/kiota/commit/d69d1b31b76e2ecc7c4ed32275c88613bd65e13e), [`9c7fac7`](https://github.com/kiotajs/kiota/commit/9c7fac7508159d9a4738d4763956d721636c12a3), [`f1d5043`](https://github.com/kiotajs/kiota/commit/f1d50431fdd70d6e200be2d23988480ede697398), [`d0c585a`](https://github.com/kiotajs/kiota/commit/d0c585a1dfdf828fa631c320e312b9b80264329e)]:
  - @kiotajs/core@0.10.0

## 0.9.0

### Minor Changes

- [#45](https://github.com/kiotajs/kiota/pull/45) [`d250cc4`](https://github.com/kiotajs/kiota/commit/d250cc4402a4e3cca16fcd1b4697578977860df0) Thanks [@augusito](https://github.com/augusito)! - Breaking: a cleanup of the API before 1.0. Each change below says how to move to it.

  **Route input is on `call.input`.** What a route's `body`, `query` and `params` schemas return is now on `call.input.body`, `call.input.query` and `call.input.params`, typed from the schemas and checked before the handler runs. `call.params` always holds the path's strings. `call.receive(schema)` is renamed `call.readBody(schema)`, for code that reads the body without a route schema. `call.parseQuery(schema)` and `call.param(name)` are gone: declare a route `query` schema (which OpenAPI documents too) or read `call.query`, and read `call.params.id`. A handler class types the parameters it reads, `Call<HttpEngine, { readonly id: string }>`, and a route that takes it must have them.

  **Types take the engine.** `Call`, `RequestHandler`, `Interceptor`, `InterceptorFunction`, `HandlerFunction`, `ExceptionHandler`, `ResponseHook` and `RouteOptions` take one engine type, such as `Call<ExpressEngine>`, instead of request and response types. Leave it out for code that works on any engine. `RoutesOf` is gone: use `Routes<Prefix, E>`.

  **Engines get one object per request, and an entry point of their own.** What engines implement moved to `@kiotajs/core/engine`: `EngineExchange`, `EngineRoute`, `EngineStartOptions`, `ListenAddress`, `RequestOf` and `ResponseOf` (with `HttpEngine`, `HttpMethod`, `ListenOptions`, `StopOptions` and `EngineAddress`, which the main entry keeps too). It also has the core's request plumbing: `matchPath` and `isPlainPath` match route paths as the app's checks read them, and `createCall` builds a `Call` as the app does. `TestEngine` and `testCall` are built on them, so they can't drift from the app. `HttpEngine` keeps `request`, `response`, `route`, `fallback`, `start` and `stop`. The per-request methods (`readRequest`, `readBody`, `readRawBody`, `signal`, `respond`, `headersSent`, `hasHeader`, `statusCode`, `finished`) moved to the new `EngineExchange`, which an engine passes to `EngineRoute.handle(exchange)` and the fallback's `handle(exchange)`. They take no request or response argument. `start` resolves with a `ListenAddress` (`{ host, port }`); the app adds `url`. Only engine authors need to change anything.

  **Exception handlers on groups.** `group.exception(Type, handler)` answers errors from that group's routes only, before the app's handlers. An `exception()` call in a module installed with `group.install(module)` now goes to the group, not the app.

  **Replacing a registration is explicit.** `new Container({ onConflict: 'keep-first' })` is gone, and `new Container()` takes no options. Register the replacement with `{ override: true }` instead, such as `container.value(Clock, fixedClock, { override: true })`; it is refused once the container has resolved services. A duplicate registration without it still throws, now with a hint.

  **Classes with constructor arguments.** `container.class(ctor, deps, options?)` and `class(key, ctor, deps, options?)` register a class built with the services its keys name, one per constructor parameter in order: `.class(SignupService, [Mailer, Clock])` in place of `.factory(SignupService, (r) => new SignupService(r.get(Mailer), r.get(Clock)))`. TypeScript checks each key against its parameter. `validate()` checks the keys of the services it doesn't build too (transient ones, and scoped ones without `scoped: true`).

  **Response checks and JSON Schema.** `checks: { responses }` is now `responses` on the app's options, since `'strip'` trims rather than checks; `checks` keeps `scoped`. The new `toJsonSchema` option converts schemas without Standard JSON Schema for `'strip'` (which used to fall back to `'warn'` for them) and, as `app.toJsonSchema`, for the `openapi` module, whose own `toJsonSchema` still wins. `JsonSchema` and `JsonSchemaConverter` are exported from `@kiotajs/core` instead of `@kiotajs/openapi`.

  **OpenAPI `prefix` is gone.** Install the module in a group (`group.install(openapi(...))`) to describe that group's routes, or pick routes with `include`.

  **Config only through `ConfigKey`.** `app.config(key, schema, options)` is gone: make a key with `new ConfigKey(description, schema, options)` and pass it to `app.config(key)`. `ConfigSchema` is folded into `Schema`.

  **Smaller renames and removals.**

  - `addressUrl(address)` is gone: `app.start()` and `onReady` hooks get an `EngineAddress` with `url`.
  - `app.declareScopeValue(key)` is `app.scopeValue(key)`.
  - The container's `ValidationError` is `ContainerValidationError`, so it isn't mistaken for a request's validation errors.
  - `readParam`, `readQuery` and `validateBody` are no longer exported: use the `call` methods.
  - Types that only described other types are no longer exported: `SchemaIssue`, `SchemaResult`, `Injected`, `CallParams`, `InputOf`, `JoinPath`, `ParamName`, `ParseQuery`, `Receive`, `RouteHandler`, `RouteParams`, `SchemaOutput`, `CheckReturn` and `JsonOf`.
  - In `@kiotajs/testing`, `testCall` takes the checked values as `input`, and `Startable` is no longer exported.

### Patch Changes

- Updated dependencies [[`d250cc4`](https://github.com/kiotajs/kiota/commit/d250cc4402a4e3cca16fcd1b4697578977860df0)]:
  - @kiotajs/core@0.9.0

## 0.8.0

### Minor Changes

- [#43](https://github.com/kiotajs/kiota/pull/43) [`2d434b4`](https://github.com/kiotajs/kiota/commit/2d434b47105eb518b9ce5cce29e607730b5b2b69) Thanks [@augusito](https://github.com/augusito)! - `app.config(key)` with a key already registered with the same schema and section now does nothing, so modules that share settings can each register them; another schema or section still throws. Routes and groups take a `security` option (OpenAPI security requirements, such as `[{ bearerAuth: [] }]`, or `[]` for a public route; a route's replaces its group's), which `@kiotajs/openapi` documents on each operation; `SecurityRequirement` is its type. The docs show typing an `inject` interceptor kept in a variable, and multi registrations for lists that several modules add to.

### Patch Changes

- Updated dependencies [[`63325b5`](https://github.com/kiotajs/kiota/commit/63325b51bb7bc8b9a7ce03b4563fcaed7982d292), [`e801f5a`](https://github.com/kiotajs/kiota/commit/e801f5aa6d7165fe569d14e688c2e60e5e0e0e56), [`343c4a3`](https://github.com/kiotajs/kiota/commit/343c4a3a1c7e70a4cb01d82007023dc9b9b0641e), [`97abaa6`](https://github.com/kiotajs/kiota/commit/97abaa6f54e2c6164b66cba35bfb99f0b5281aec), [`2d434b4`](https://github.com/kiotajs/kiota/commit/2d434b47105eb518b9ce5cce29e607730b5b2b69)]:
  - @kiotajs/core@0.8.0

## 0.7.0

### Minor Changes

- [#31](https://github.com/kiotajs/kiota/pull/31) [`3c1d668`](https://github.com/kiotajs/kiota/commit/3c1d668d8791855e1fa70f33e1b08ba070e6b4b4) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** a smaller, more general setup API.

  - `onConfigured` is gone. Use `onStart`: it runs once the configuration is read, and `ExpressEngine` now adds the routes to the Express app as it starts listening, after the start hooks, so Express middleware an `onStart` hook adds still runs before every route. A path Express can't read still fails before the start hooks run. Express error handlers go in an `onReady` hook, or after `start` resolves.
  - Modules, setups, apps and routes are typed by their engine alone: `Module<E>`, `ApplicationSetup<E>`, `Application<E>` and `Routes<Prefix, E>` (prefix first; both default to any engine). `RequestOf<E>` and `ResponseOf<E>` give an engine's request and response types. `RoutesAt` is removed (write `Routes<'/admin'>`), and `RoutesOf<Req, Res, Prefix>` is the old `Routes<Req, Res, Prefix>`. `ExpressModule` is `Module<ExpressEngine>` and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`; `openapi<E>()` takes the engine type. `prefix` is typed `string` on the app and in modules.
  - `strictReturns`, `Register` and `ExtraFields` are removed. The compile-time check of handler returns is unchanged otherwise; catch extra fields with strict response schemas (`z.strictObject`) and `checks: { responses: 'throw' }` in tests.
  - The default logger is `console` under `NODE_ENV=test` too, so a failing request says why. Pass `testLogger()` to keep tests quiet.

- [#34](https://github.com/kiotajs/kiota/pull/34) [`8c9cb9f`](https://github.com/kiotajs/kiota/commit/8c9cb9ff6f9933a81c77c3ddfc67c083c6946f3a) Thanks [@augusito](https://github.com/augusito)! - `group.install(module)`: a module installed in a group puts its routes and interceptors in the group (its prefix, documentation and interceptors), while its services, configuration, hooks and exception handlers stay the app's. `RoutesOf` takes the engine as a fourth type parameter, for `install`.

  **Breaking (@kiotajs/openapi):** the `intercept` option is removed. Install the module in a group instead, `admin.intercept(requireStaff).install(openapi({ info }))`: its route then sits under the group's prefix and behind its interceptors, and the document describes the group's routes unless `prefix` says otherwise.

### Patch Changes

- Updated dependencies [[`b1cd9b5`](https://github.com/kiotajs/kiota/commit/b1cd9b591892e91c8fc872e429ea91ff27597b20), [`3c1d668`](https://github.com/kiotajs/kiota/commit/3c1d668d8791855e1fa70f33e1b08ba070e6b4b4), [`8c9cb9f`](https://github.com/kiotajs/kiota/commit/8c9cb9ff6f9933a81c77c3ddfc67c083c6946f3a), [`400b14b`](https://github.com/kiotajs/kiota/commit/400b14b874ee2d799357b5d312c99b7f0501605c), [`186f817`](https://github.com/kiotajs/kiota/commit/186f817ef040ca4632b595fc7419fdb62970c196)]:
  - @kiotajs/core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [[`950884f`](https://github.com/kiotajs/kiota/commit/950884f184fcd9ae8d2870f4aebd7bd4ca40f7a4), [`68f4787`](https://github.com/kiotajs/kiota/commit/68f47872cc1255a7414393a74851288ff6374c23)]:
  - @kiotajs/core@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [[`1876ad6`](https://github.com/kiotajs/kiota/commit/1876ad66f6af4e6fc22b1cddb276096c4975fa7a)]:
  - @kiotajs/core@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [[`91e24c9`](https://github.com/kiotajs/kiota/commit/91e24c90abcb2760a9361fcd6e5c1c246ee3b96a), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967)]:
  - @kiotajs/core@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408), [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1), [`b1a20f5`](https://github.com/kiotajs/kiota/commit/b1a20f53485ee0111f22992d675ada583f6d21c4), [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2), [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065), [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6)]:
  - @kiotajs/core@0.3.0

## 0.2.1

### Patch Changes

- [#14](https://github.com/kiotajs/kiota/pull/14) [`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f) Thanks [@augusito](https://github.com/augusito)! - `openapi()` takes `intercept`, interceptors for the document's route only, so a document such as an admin API's can
  sit behind authentication. `prefix: '/admin'` (on `openapi()` and `buildOpenApi`) describes only the routes under a
  path prefix, as a shorthand for `include`.
- Updated dependencies [[`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f)]:
  - @kiotajs/core@0.2.1

## 0.2.0

### Minor Changes

- [#11](https://github.com/kiotajs/kiota/pull/11) [`a72a619`](https://github.com/kiotajs/kiota/commit/a72a619fe1032e19b1b7f8fa138290087856f04f) Thanks [@augusito](https://github.com/augusito)! - New package: `@kiotajs/openapi` builds an OpenAPI 3.1 document from an app's routes, their declared `body`, `query` and `params` schemas and their documentation (`summary`, `tags`, `responses`...), converting schemas with Standard JSON Schema (Zod 4 implements it). `openapi(options)` is a module that builds the document as the app starts and serves it at `/openapi.json`; `buildOpenApi(app.routes(), options)` returns it.

### Patch Changes

- Updated dependencies [[`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677)]:
  - @kiotajs/core@0.2.0
