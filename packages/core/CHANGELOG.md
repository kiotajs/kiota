# @kiotajs/core

## 0.17.1

### Patch Changes

- [#98](https://github.com/kiotajs/kiota/pull/98) [`97aa1a1`](https://github.com/kiotajs/kiota/commit/97aa1a179f073ee169aa53c4f42458bed2814f49) Thanks [@augusito](https://github.com/augusito)! - Binary bodies and streams sent with a success the route doesn't document no longer take the `contentType` of a `default` response that has a schema, since nothing checks that they are what it describes. A `reply(206, bytes)` could go out as `application/problem+json`.

- [#98](https://github.com/kiotajs/kiota/pull/98) [`e119f0e`](https://github.com/kiotajs/kiota/commit/e119f0e925e4162ba64f41217c7e2cba444c9e0a) Thanks [@augusito](https://github.com/augusito)! - An object that a scope had as a value of its own is given back when later scopes get it from a pool. A scoped factory that returned it in the first scope left it marked as owned, so its `dispose` hook never ran for it again.

- [#98](https://github.com/kiotajs/kiota/pull/98) [`d39c79a`](https://github.com/kiotajs/kiota/commit/d39c79a5f3317d321a61398469798fa3ad0856ba) Thanks [@augusito](https://github.com/augusito)! - On routes with a `body`, `query` or `params` schema, a `Proxy` of the call that hides symbols or wraps objects no longer fails the request with a `TypeError`. What the handler writes to a member with a getter and a setter goes through the proxy too: the value was lost.

- [#101](https://github.com/kiotajs/kiota/pull/101) [`b724b1c`](https://github.com/kiotajs/kiota/commit/b724b1cca74ca1e8f60da594a6d5d2afd52ea219) Thanks [@augusito](https://github.com/augusito)! - On Node.js, reading one of a request's headers, such as `call.headers.get('authorization')`, no longer makes a `Headers` of them all first. A browser sends about 16: a `GET` from one to a route that checks a token takes almost a fifth less processor time.

- [#98](https://github.com/kiotajs/kiota/pull/98) [`5403e6e`](https://github.com/kiotajs/kiota/commit/5403e6ecfebdf5bb3058c730d2d612fdfe2b732c) Thanks [@augusito](https://github.com/augusito)! - A scoped factory with a `dispose` hook that returns a singleton no longer disposes it. When the singleton had no way of its own to be disposed, the hook ran at the end of every scope, such as each request, so it closed a client that they all share.

  **If you rely on such a hook** after each request, for example to commit a transaction or flush a buffer on a shared object, it no longer runs. Have the scoped factory return an object of its own, such as `{ db: r.get(Database) }`, whose hook runs at the end of every scope. Only 0.17.0 ran the hook for a singleton every time; earlier versions ran it once.

## 0.17.0

### Minor Changes

- [#92](https://github.com/kiotajs/kiota/pull/92) [`a4c8b76`](https://github.com/kiotajs/kiota/commit/a4c8b76d3de77744b5af07e7c6e5a974f8d32c9c) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** a route that documents a success status must answer with one it documents. A handler that returned a plain value (a `200`) where the route documents only `201` used to send every field unchecked. It no longer compiles, and at run time it is a response mismatch, which `onResponseMismatch` handles. Return `reply(201, body)`, or add the status to `responses`. A route with a `default` response is checked against that instead, and sent with its `contentType`. `ResponseValidationError` has the documented statuses as `documented`.

  The type error of a handler whose body doesn't fit now names each wrong field, such as `"cart.total: is missing"`, and a body whose fields are all optional is checked too.

### Patch Changes

- [#95](https://github.com/kiotajs/kiota/pull/95) [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c) Thanks [@augusito](https://github.com/augusito)! - A scoped factory with a `dispose` hook that gets its object from a pool, such as `pool.connect()`, gives it back each time. Only the first scope that got an object disposed it, so later requests never returned it and the pool ran out.

- [#95](https://github.com/kiotajs/kiota/pull/95) [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c) Thanks [@augusito](https://github.com/augusito)! - An interceptor that passes on a `Proxy` of the call is heard on routes with a `body`, `query` or `params` schema too: the handler got the request's own `headers`, `query`, `client` and `signal`, and not what the proxy gives.

- [#92](https://github.com/kiotajs/kiota/pull/92) [`3673492`](https://github.com/kiotajs/kiota/commit/3673492a0fe75aa737861e181e07c78c7fc784dd) Thanks [@augusito](https://github.com/augusito)! - Clearer errors for scope values: `start` names the routes that need a service nothing registers, and suggests `declareScopeValue`; and a request that needs a declared value nothing set says so.

- [#95](https://github.com/kiotajs/kiota/pull/95) [`2bda4e1`](https://github.com/kiotajs/kiota/commit/2bda4e1bef1ed554c694872524111c095c62a94c) Thanks [@augusito](https://github.com/augusito)! - A handler that isn't async and returns one of several things, such as an `HttpError` or a body, now compiles on a route with `responses`. Some correct ones were refused and some wrong ones missed: each thing it may return is checked on its own now, as for an async handler.

## 0.16.1

### Patch Changes

- [#85](https://github.com/kiotajs/kiota/pull/85) [`94dc337`](https://github.com/kiotajs/kiota/commit/94dc337c36630dc9d5fe8f2453ff6a14e00f2839) Thanks [@augusito](https://github.com/augusito)! - The packages' READMEs show kiota's logo, an egg in a nest. Your code needs no change for this.

## 0.16.0

### Minor Changes

- [#81](https://github.com/kiotajs/kiota/pull/81) [`6942eb7`](https://github.com/kiotajs/kiota/commit/6942eb7b05d2df3bf573adb59c5f90a659b34593) Thanks [@augusito](https://github.com/augusito)! - The documentation has a website, https://kiotajs.github.io/kiota/, which the packages now link to. It has a [guide for coding agents](https://kiotajs.github.io/kiota/agents) too, and every page as Markdown. Your code needs no change for this.

## 0.15.0

### Minor Changes

- [#78](https://github.com/kiotajs/kiota/pull/78) [`de3c395`](https://github.com/kiotajs/kiota/commit/de3c39553505e5622289134503130f9a36615df9) Thanks [@augusito](https://github.com/augusito)! - The `trustProxy` option also takes a function of the container, so that the list can come from `app.config`: `trustProxy: (container) => container.get(ProxySettings).TRUSTED_PROXIES`. It runs once as the app starts, after the settings are read and before the start hooks; a list that isn't valid fails `start`.

## 0.14.0

### Minor Changes

- [#70](https://github.com/kiotajs/kiota/pull/70) [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4) Thanks [@augusito](https://github.com/augusito)! - `etag()` is an interceptor that sends an `ETag` with each `200` answer to a `GET`, and a `304` without a body to a client that has it already: `catalog.intercept(etag())`. A tag of your own, from a `reply` or `call.setHeader`, is kept.

- [#70](https://github.com/kiotajs/kiota/pull/70) [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4) Thanks [@augusito](https://github.com/augusito)! - `declareScopeValue` is on groups too, and counts only where it is called. Declared in a group, or by a module installed in one, a value is provided for that group's routes. `start` now refuses a route or an interceptor elsewhere that needs it, itself or through the services it names, instead of letting it fail on every request. An app that declares a value inside a group and uses it outside must declare it on the app, or move the route into the group.

- [#70](https://github.com/kiotajs/kiota/pull/70) [`74f34b2`](https://github.com/kiotajs/kiota/commit/74f34b2c137d70a0dcbb12a5ed9792647bdebf37) Thanks [@augusito](https://github.com/augusito)! - `logMethods(write)` makes the methods of a `Logger` from one function, which gets each line's level, fields and message, so a wrapper around a library, or around another logger, no longer has to tell `log.info(message)` from `log.info(fields, message)` itself: `const log: Logger = logMethods((level, fields, message) => { ... })`.

- [#70](https://github.com/kiotajs/kiota/pull/70) [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4) Thanks [@augusito](https://github.com/augusito)! - `onResponseMismatch` can be a function, `(error, body, call) => ...`, that decides what a response that doesn't match its schema does: throw (or return) the error to fail the request, or return what to send instead. So an app can fail a read, and answer a change that is already saved without sending the wrong body. `'warn'` now logs to the request's logger, with its fields.

- [#71](https://github.com/kiotajs/kiota/pull/71) [`939d494`](https://github.com/kiotajs/kiota/commit/939d49436393c24136c91094395ede3f7bc5f36e) Thanks [@augusito](https://github.com/augusito)! - **`call.client` says who sent a request, behind a proxy too**, the same on every engine: its `address`, `protocol` and `host`. Name your proxies in the new `trustProxy` option, and their `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` headers count; anybody else's never do.

  ```ts
  const app = new Application(engine, { trustProxy: ['10.0.0.0/8'] });
  app.get('/', ({ client }) => client.address);
  ```

  In tests, `TestEngine`'s calls take a `connection`, and `testCall` a `client`.

  Changed for engine authors: an `HttpExchange` has a `connection`, `{ address, secure }`. `requestConnection` (@kiotajs/core/node) makes it for a `node:http` request.

### Patch Changes

- [#76](https://github.com/kiotajs/kiota/pull/76) [`4befc39`](https://github.com/kiotajs/kiota/commit/4befc394b01f1cc93afcc4f9b2e7d5a16fc6fc0e) Thanks [@augusito](https://github.com/augusito)! - Fix what a review of kiota's performance found:

  - A route with a `query` schema reads a query string of thousands of keys in one pass. One of 14 KB took some 50 ms of processor time.
  - A `400` for an invalid request lists the first 100 problems at most, as does a `ResponseValidationError`. A 1 MB body of invalid items got an answer of 40 MB. A `ConfigError` still lists every problem.
  - Clients that leave while many requests wait for their turn on their connections no longer hold up the server.
  - Checking a response against its schema takes less time.

- [#75](https://github.com/kiotajs/kiota/pull/75) [`913f59c`](https://github.com/kiotajs/kiota/commit/913f59cb66025ece2ee60c1b26eed8c0558f0d38) Thanks [@augusito](https://github.com/augusito)! - Fix what a review of the whole source found:

  - On Fastify, a request whose handler rejected with `undefined` (`Promise.reject()`) was never answered, nor logged. It is a `500` now.
  - On Express, a handler that threw `undefined`, `null` or another falsy value, `'route'` or `'router'` passed the request on to later middleware, or a `404`, and nothing was logged. It is a `500` now.
  - On Fastify, response hooks get the error of a stream whose first chunk is an object.
  - `{ override: true }` is refused after `container.build()`, `app.start()` or `getAll()` too, as it was after `get()`.
  - An OpenAPI document gives a named string schema (`z.string().meta({ id })`) as `text/plain`, as it is sent, and describes routes whose paths differ only in parameter names as one path, with the first one's names.
  - `engineChecks` has a check that a thrown value that is no `Error` is reported.

- [#73](https://github.com/kiotajs/kiota/pull/73) [`d63eb93`](https://github.com/kiotajs/kiota/commit/d63eb9363de4120472ed13518c9b949773e4b13d) Thanks [@augusito](https://github.com/augusito)! - Tidy the internals and the doc comments. Nothing changes in how they behave.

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

- [#68](https://github.com/kiotajs/kiota/pull/68) [`7327e46`](https://github.com/kiotajs/kiota/commit/7327e46d5425a779a9cdc5b73c131a7983c262f1) Thanks [@augusito](https://github.com/augusito)! - **A request over HTTP takes a third to a half less processor time** on `NodeEngine` and Fastify, and about a quarter less on Express: opening its scope, running its interceptors and reading its body do less, and what it leaves behind is freed at once instead of at the next full garbage collection.

  Changed for engine authors: `app.match` returns an `HttpMatch`, whose `params` are the path parameters it returned before. Give it to `app.handle(exchange, match)`, which then doesn't look for the route again.

### Patch Changes

- [#63](https://github.com/kiotajs/kiota/pull/63) [`df4accd`](https://github.com/kiotajs/kiota/commit/df4accdc496015dd6f646b6c84ca86f22235da70) Thanks [@augusito](https://github.com/augusito)! - A request costs the app less CPU and memory: what a request leaves behind is freed by the next small garbage collection instead of the next full one, and opening its scope makes fewer collections.

- [#62](https://github.com/kiotajs/kiota/pull/62) [`98301f0`](https://github.com/kiotajs/kiota/commit/98301f08d35e54c1138da6dbf0346e1da86ae654) Thanks [@augusito](https://github.com/augusito)! - - A request that a client sent without waiting for the answer to its previous one on the same connection now ends when the client goes away: its `call.signal` aborts, its response hooks run and its scope is disposed. On Express, all of that never happened if the previous answer was still to come.
  - A `204`, `205` or `304` is sent without the body returned with it, on every engine: a stream returned with a `205` was sent on Express.

- [#69](https://github.com/kiotajs/kiota/pull/69) [`0e4fd1c`](https://github.com/kiotajs/kiota/commit/0e4fd1c747c15d3ad21529280f96888fd00fce01) Thanks [@augusito](https://github.com/augusito)! - A request body that comes in very small chunks takes memory for its size only: one of 1 MiB, sent a byte at a time, held about 190 MB while it was read. Reading a body on `NodeEngine`, and on the other engines when no parser of theirs did, takes a little less processor time too.

## 0.12.0

### Minor Changes

- [#60](https://github.com/kiotajs/kiota/pull/60) [`9bedb75`](https://github.com/kiotajs/kiota/commit/9bedb7547a7ca83ed5344415c4e21a21c88b67b6) Thanks [@augusito](https://github.com/augusito)! - `exception(type, status)` takes the problem's `type` and `title` as options, so clients can tell apart errors with the same status: `app.exception(PricesChangedError, 422, { type: 'https://example.com/problems/prices-changed' })`.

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

- [#53](https://github.com/kiotajs/kiota/pull/53) [`c24f500`](https://github.com/kiotajs/kiota/commit/c24f5003c7a481c3982810089766c3171a6260c3) Thanks [@augusito](https://github.com/augusito)! - Refuse async modules and fix three smaller faults:

  - `install` and `group` throw for an `async` module or group function. Nothing waited for one, so what it added after an `await`, such as an interceptor that guards the group, was missed.
  - `app.stop()` awaited in an `onStopping` or `onStopped` hook rejects instead of hanging.
  - On Express, a wildcard parameter no longer includes the path's trailing slash: `/files/a/` gives `/files/*rest` the value `a`, as on `TestEngine`. `engineChecks` checks it.
  - Adding many routes is faster.

## 0.10.0

### Minor Changes

- [#49](https://github.com/kiotajs/kiota/pull/49) [`812161b`](https://github.com/kiotajs/kiota/commit/812161b1b98e60d5a4abc559f84cb05b527bd9a1) Thanks [@augusito](https://github.com/augusito)! - Breaking: every request now goes through the app from start to end, and engines agree on more.

  **Bodies are read when the app asks.** `ExpressEngine` no longer installs `express.json()`. It parses a JSON body the first time a `body` schema or `call.readBody` needs it, after the interceptors. A malformed or too large body is an `HttpError` that your interceptors' headers, exception handlers and `onResponse` hooks see; a request answered `401` or `404` never has its body parsed. `call.request.body` is `undefined` unless Express middleware of your own set it: use a `body` schema or `call.readBody`. `call.rawBody()` works for any content type, with nothing to set up.

  **Errors from Express go through the app too.** A client error (`4xx`, or an `HttpError`) from Express or its middleware, such as for a malformed path, reaches the app's interceptors, exception handlers and hooks, as a request no route matched does.

  **Repeated headers.** `call.appendHeader(name, value)` adds a value beside the others, such as a second cookie. Header values in `reply` and `HttpError` may be arrays. `call.responseHeaders` of `testCall` and `TestResponse.headers` may then hold arrays.

  **Streams.** A handler can return a readable stream (Node.js or web) or a `Blob`, and it is sent as its bytes. It used to go out as a `200` with its internal state as JSON.

  **`HEAD`.** `TestEngine` answers `HEAD` with a `GET` route, as Express does, and every engine must.

  **A rethrown error reaches the next handler.** An `exception` handler that rethrows its error passes it to a less specific one at the same level, such as a catch-all for `Error`.

  For engine authors: `readBody` and `readRawBody` are called only when asked for and may reject with an `HttpError`; `fallback`'s handler takes an optional `HttpError`; `getHeader(name)` replaces `hasHeader(name)`; `respond` must send streams, `Blob`s and array headers. `createCall` returns `headers()`. `engineChecks` covers all of it, and more.

  On Deno, `ExpressEngine` no longer leaves a connection stuck after a request whose body nobody read, and `stop` no longer waits forever for one that carried a streamed response.

- [#49](https://github.com/kiotajs/kiota/pull/49) [`d69d1b3`](https://github.com/kiotajs/kiota/commit/d69d1b31b76e2ecc7c4ed32275c88613bd65e13e) Thanks [@augusito](https://github.com/augusito)! - Breaking: what a route declares means the same on every engine, in every mode and in the OpenAPI document.

  **One path syntax.** A route path is made of literal segments, `:name` for a whole segment and a last `*name`. Any other, such as `/users{/:id}` or `/files/:name.json`, is refused when the route is added, on every engine. Add a route for each form of an optional path, and take a segment apart in the handler. `ExpressEngine` refuses an app with `case sensitive routing` or `strict routing` on.

  **Documentation goes under `docs`.** `{ summary: 'List orders', tags: ['orders'] }` is now `{ docs: { summary: 'List orders', tags: ['orders'] } }`, on routes and groups. `responses` stays beside `body`, `query` and `params`, since kiota checks it. The old place is refused with a message that says so. `app.routes()` lists `docs` the same way.

  **One rule for responses.** `responses: 'strip'` is gone: use `'warn'` in production. `'warn'` and `'throw'` send the same bytes, what the schema returns, so defaults and transforms are applied and unlisted fields dropped. A `ResponseValidationError` is now an ordinary error: exception handlers, a catch-all included, can answer it, and one nobody answers goes to the engine, so `TestEngine` rejects with it and Express sends a `500` that says nothing about your schemas.

  **`service(...)` handlers are checked too.** What a handler class returns must fit the route's `responses`, as for a function.

  **`toJsonSchema` is an option of `@kiotajs/openapi` only.** The app's option and `app.toJsonSchema` are gone, and `JsonSchema` and `JsonSchemaConverter` are exported from `@kiotajs/openapi`.

  For engine authors: `route.path` is parsed, `{ text, segments }`. `@kiotajs/core/engine` exports `parsePath`, and `matchPath` takes a parsed path; `isPlainPath` is gone. It also exports `logLevels`.

- [#49](https://github.com/kiotajs/kiota/pull/49) [`9c7fac7`](https://github.com/kiotajs/kiota/commit/9c7fac7508159d9a4738d4763956d721636c12a3) Thanks [@augusito](https://github.com/augusito)! - **Unmatched methods answer `405`.** A request for a path that has routes, but none for its method, is answered `405` with an `Allow` header, through the app's interceptors and exception handlers. It was a `404`.

  Breaking renames:

  - `container.validate()` is `container.build()`, since it builds every singleton. `ContainerValidationError` is `ContainerBuildError`, `ValidateOptions` is `BuildOptions` and `ValidationFailure` is `BuildFailure`.
  - `app.scopeValue(key)` is `app.declareScopeValue(key)`, since it declares a value and sets none.
  - `engine.app` is `engine.express` on `ExpressEngine`, and so is its option: `new ExpressEngine({ express: express() })`.

  Breaking: **a container key is a class or a `Token`**. Strings and symbols carried no type, so `get<number>('port')` compiled whatever `'port'` held. Replace `'port'` with `const Port = new Token<number>('port')`.

- [#49](https://github.com/kiotajs/kiota/pull/49) [`f1d5043`](https://github.com/kiotajs/kiota/commit/f1d50431fdd70d6e200be2d23988480ede697398) Thanks [@augusito](https://github.com/augusito)! - Corrections that make mistakes fail early.

  **Unknown route and group options are refused.** `{ summary: 's', intercepts: [auth] }` used to compile and serve the route without its interceptor. Adding such a route or group now throws, naming the closest option.

  **A failed `start` can't hang.** Its cleanup now waits at most `stopTimeout` for requests in flight, and an error during it is logged. `app.stop()` called by a start or ready hook rejects with an `ApplicationError`, where awaiting it used to wait forever: throw from the hook to stop the app.

  **`HttpError` takes a `type`.** `new HttpError(409, 'Sold out', { type: 'https://example.com/problems/out-of-stock' })` sends it as the Problem Details' `type`, which is `about:blank` otherwise.

  Requests are also cheaper: a scope's values no longer record where they were set, so errors about them have no `sites` entry for them.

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

## 0.8.0

### Minor Changes

- [#40](https://github.com/kiotajs/kiota/pull/40) [`63325b5`](https://github.com/kiotajs/kiota/commit/63325b51bb7bc8b9a7ce03b4563fcaed7982d292) Thanks [@augusito](https://github.com/augusito)! - Add `call.setHeader(name, value)`: a header sent with the request's response, whatever answers it, errors and the 404 included, such as a request id or a CORS header set from an interceptor. A header the response sets itself wins, including one the handler set on `call.response` where the engine has the new optional `HttpEngine.hasHeader` (Express and `TestEngine` do). Invalid names and values, and `content-length`/`transfer-encoding`, throw where set.

  Add a logger per request: `call.log`, the app's logger with the fields `call.addLogFields(fields)` added (such as `{ requestId }`) on every line, also in each request's scope under `RequestLog` for scoped services. The app's own per-request lines (trace, and a failure answered with a `5xx`) go through it. `Logger` gains an optional `child(fields)` (pino's), and `withLogFields(log, fields)` adds fields to any logger. `testCall` has a `log` option, `log`, `addLogFields`, `setHeader` and `responseHeaders`. The docs have a request-id recipe.

- [#44](https://github.com/kiotajs/kiota/pull/44) [`e801f5a`](https://github.com/kiotajs/kiota/commit/e801f5aa6d7165fe569d14e688c2e60e5e0e0e56) Thanks [@augusito](https://github.com/augusito)! - Add `call.signal`: an `AbortSignal` that aborts when the client goes away before the response is complete, so handlers can pass it to `fetch` or a database driver and stop slow work. An error that is the signal's reason ends the request quietly (not logged as a failure, not left to the engine; `onResponse` gets it with no status). Engines provide it through the new optional `HttpEngine.signal(request, response)`; `ExpressEngine` aborts on a connection closed before the response finished (including by `stop({ timeout })`), and `TestEngine.call` and `testCall` take a `signal` option. `engineChecks` checks it for engines that have it.

- [#38](https://github.com/kiotajs/kiota/pull/38) [`343c4a3`](https://github.com/kiotajs/kiota/commit/343c4a3a1c7e70a4cb01d82007023dc9b9b0641e) Thanks [@augusito](https://github.com/augusito)! - Add a `trace` level to `Logger`, and trace what the app does. This is a breaking change for anyone who implements `Logger`: add a `trace` method, and preferably `isLevelEnabled(level)`, which the app asks before building a trace line.

  At `trace`, the app logs each request's matched route, what happened to an error, and its status and duration, plus the steps of starting and stopping. The default logger is now `consoleLogger()` (new), which writes `debug` and above to `console`, so tracing is off; use `consoleLogger({ level: 'trace' })` to see it. It sends `trace` to `console.debug`, never `console.trace`. `LogLevel` moves to `@kiotajs/core`. `testLogger()` records `trace` with the new `level: 'trace'` option, and has `isLevelEnabled`.

- [#42](https://github.com/kiotajs/kiota/pull/42) [`97abaa6`](https://github.com/kiotajs/kiota/commit/97abaa6f54e2c6164b66cba35bfb99f0b5281aec) Thanks [@augusito](https://github.com/augusito)! - Add `call.rawBody()`: the request body's bytes exactly as they arrived (empty for no body), such as to check a webhook's signature, next to the parsed body `receive` reads. Engines give them through the new optional `HttpEngine.readRawBody`; without it, or when the engine kept no bytes, `rawBody` rejects with an `ApplicationError`. `ExpressEngine`'s default app keeps the bytes of the JSON bodies it parses, and `keepRawBody`, a body parser's `verify` option, does the same for an app you pass (`express.json`, `express.urlencoded`, `express.text`); a `Buffer` body from `express.raw()` is returned as is. `TestEngine` and `testCall` take a `rawBody` option, and default to the body as a client would send it. The docs have a webhook recipe.

- [#43](https://github.com/kiotajs/kiota/pull/43) [`2d434b4`](https://github.com/kiotajs/kiota/commit/2d434b47105eb518b9ce5cce29e607730b5b2b69) Thanks [@augusito](https://github.com/augusito)! - `app.config(key)` with a key already registered with the same schema and section now does nothing, so modules that share settings can each register them; another schema or section still throws. Routes and groups take a `security` option (OpenAPI security requirements, such as `[{ bearerAuth: [] }]`, or `[]` for a public route; a route's replaces its group's), which `@kiotajs/openapi` documents on each operation; `SecurityRequirement` is its type. The docs show typing an `inject` interceptor kept in a variable, and multi registrations for lists that several modules add to.

## 0.7.0

### Minor Changes

- [#35](https://github.com/kiotajs/kiota/pull/35) [`b1cd9b5`](https://github.com/kiotajs/kiota/commit/b1cd9b591892e91c8fc872e429ea91ff27597b20) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** two small cleanups.

  - `validateScoped` and `validateResponses` move under one `checks` option: `new Application(engine, { checks: { scoped: true, responses: 'throw' } })`. `ApplicationChecks` types it.
  - `testClient(app, { headers })` is removed: `(await testClient(app)).with({ headers })` does the same, and `with` was already the way to add an identity.

- [#31](https://github.com/kiotajs/kiota/pull/31) [`3c1d668`](https://github.com/kiotajs/kiota/commit/3c1d668d8791855e1fa70f33e1b08ba070e6b4b4) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** a smaller, more general setup API.

  - `onConfigured` is gone. Use `onStart`: it runs once the configuration is read, and `ExpressEngine` now adds the routes to the Express app as it starts listening, after the start hooks, so Express middleware an `onStart` hook adds still runs before every route. A path Express can't read still fails before the start hooks run. Express error handlers go in an `onReady` hook, or after `start` resolves.
  - Modules, setups, apps and routes are typed by their engine alone: `Module<E>`, `ApplicationSetup<E>`, `Application<E>` and `Routes<Prefix, E>` (prefix first; both default to any engine). `RequestOf<E>` and `ResponseOf<E>` give an engine's request and response types. `RoutesAt` is removed (write `Routes<'/admin'>`), and `RoutesOf<Req, Res, Prefix>` is the old `Routes<Req, Res, Prefix>`. `ExpressModule` is `Module<ExpressEngine>` and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`; `openapi<E>()` takes the engine type. `prefix` is typed `string` on the app and in modules.
  - `strictReturns`, `Register` and `ExtraFields` are removed. The compile-time check of handler returns is unchanged otherwise; catch extra fields with strict response schemas (`z.strictObject`) and `checks: { responses: 'throw' }` in tests.
  - The default logger is `console` under `NODE_ENV=test` too, so a failing request says why. Pass `testLogger()` to keep tests quiet.

- [#34](https://github.com/kiotajs/kiota/pull/34) [`8c9cb9f`](https://github.com/kiotajs/kiota/commit/8c9cb9ff6f9933a81c77c3ddfc67c083c6946f3a) Thanks [@augusito](https://github.com/augusito)! - `group.install(module)`: a module installed in a group puts its routes and interceptors in the group (its prefix, documentation and interceptors), while its services, configuration, hooks and exception handlers stay the app's. `RoutesOf` takes the engine as a fourth type parameter, for `install`.

  **Breaking (@kiotajs/openapi):** the `intercept` option is removed. Install the module in a group instead, `admin.intercept(requireStaff).install(openapi({ info }))`: its route then sits under the group's prefix and behind its interceptors, and the document describes the group's routes unless `prefix` says otherwise.

- [#33](https://github.com/kiotajs/kiota/pull/33) [`400b14b`](https://github.com/kiotajs/kiota/commit/400b14b874ee2d799357b5d312c99b7f0501605c) Thanks [@augusito](https://github.com/augusito)! - **Breaking:** with `checks.responses` set to `'warn'` or `'throw'`, a body that passes its schema is sent as the schema returns it, as Fastify does with response schemas. A `z.object` drops the fields it doesn't list, so internal fields can't leak; `z.looseObject` keeps them. Interceptors see the schema's output too, and a `Date` goes out as the ISO string the schema checked. In production, `'strip'` drops the unlisted fields without checking the rest.

- [#36](https://github.com/kiotajs/kiota/pull/36) [`186f817`](https://github.com/kiotajs/kiota/commit/186f817ef040ca4632b595fc7419fdb62970c196) Thanks [@augusito](https://github.com/augusito)! - `checks.responses: 'strip'`: the cheap leak guard for production. It drops the fields a response's schema doesn't list, trimming by the schema's JSON Schema (built once per schema), without checking anything else, so it costs one walk over the body. A schema without JSON Schema is checked as with `'warn'` instead, and the log says so as the app starts. A `"__proto__"` key in a body is kept as a field, as `JSON.stringify` sends it. `'warn'` and `'throw'` also got cheaper: the body's JSON form is now built in one walk, not by `JSON.stringify` and `JSON.parse`.

## 0.6.0

### Minor Changes

- [#27](https://github.com/kiotajs/kiota/pull/27) [`950884f`](https://github.com/kiotajs/kiota/commit/950884f184fcd9ae8d2870f4aebd7bd4ca40f7a4) Thanks [@augusito](https://github.com/augusito)! - `inject(keys, fn)`: a function handler or interceptor that names the services it takes, so `start` checks them as it checks `service()` keys. Each request resolves them from its scope, in order, and passes them before the call (and `next`): `app.get('/products', inject([ProductService], (products, call) => ...))`. Classes and tokens type their argument; the call is typed from the route and the typed return check still applies. A key that is neither registered nor a scope value (the engine's request and response, or one named with `app.scopeValue`) fails `start` with "Routes use services that are not registered". A function handler on a route without options also gets its call typed now when it is made by a call such as `inject(...)`.

### Patch Changes

- [#27](https://github.com/kiotajs/kiota/pull/27) [`68f4787`](https://github.com/kiotajs/kiota/commit/68f47872cc1255a7414393a74851288ff6374c23) Thanks [@augusito](https://github.com/augusito)! - With `strictReturns`, a body whose only problem is fields its schema doesn't list now fails with an error that names them first, such as `kiota: the 200 response has a field its schema doesn't list: product.handle`, so it stays readable when TypeScript truncates the types. Other mismatches keep `kiota: the handler returns a body its responses do not document`. The docs mention `noErrorTruncation` for the full details.

## 0.5.0

### Minor Changes

- [#25](https://github.com/kiotajs/kiota/pull/25) [`1876ad6`](https://github.com/kiotajs/kiota/commit/1876ad66f6af4e6fc22b1cddb276096c4975fa7a) Thanks [@augusito](https://github.com/augusito)! - `strictReturns`: a type-only switch, turned on once with `declare module '@kiotajs/core' { interface Register { strictReturns: true } }`, that makes the compile-time check of handler returns also fail a body with a field its schema doesn't list, at any depth. The error's `extra` names the field, such as `'items.qty'`. `Register` and `ExtraFields<Json, Input>` are exported.

## 0.4.0

### Minor Changes

- [#22](https://github.com/kiotajs/kiota/pull/22) [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967) Thanks [@augusito](https://github.com/augusito)! - With `validateResponses: 'throw'`, a mismatch is now answered with a `500` whose Problem Details name it (`detail`, `route`, and each issue under `errors`), so a failing test shows why, and it is logged. Like an `HttpError`, it goes only to an exception handler for `ResponseValidationError`, not to a catch-all such as `exception(Error, 500)`. It used to go to the engine.

- [#22](https://github.com/kiotajs/kiota/pull/22) [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967) Thanks [@augusito](https://github.com/augusito)! - A module sees the app's engine with its own type: `Application`, `ApplicationSetup` and `Module` take the engine as a third type parameter, and `ExpressModule`'s `app.engine` is the `ExpressEngine`, so a module can add Express middleware with `app.engine.app.use(...)` instead of being handed the engine.

  This is a type-only breaking change: an `ExpressModule` now installs only on an app typed with the `ExpressEngine`, as `new Application(new ExpressEngine())` is. Code that types the app as `Application<Request, Response>` needs `Application<Request, Response, ExpressEngine>` to install one.

- [#22](https://github.com/kiotajs/kiota/pull/22) [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967) Thanks [@augusito](https://github.com/augusito)! - Handlers are type-checked against their route's `responses`: a plain value against the `200` schema and `reply(status, body)` against its status's schema, as JSON sends them (a `Date` as its ISO string). A handler that doesn't fit fails to compile; one typed to return `unknown` opts out. `reply` now returns `Reply<Status, Body>`. This is a type-only breaking change for routes whose handlers send what their `responses` don't document.

### Patch Changes

- [#24](https://github.com/kiotajs/kiota/pull/24) [`91e24c9`](https://github.com/kiotajs/kiota/commit/91e24c90abcb2760a9361fcd6e5c1c246ee3b96a) Thanks [@augusito](https://github.com/augusito)! - The compile-time check of handler returns no longer rejects bodies that fit: properties typed `any` or `unknown` stay required, tuples stay tuples, a handler typed to return only `object` is left unchecked, `toJSON(key)` methods are applied, and `undefined` items in an array count as `null`. With a status that may be one of several, as in `reply(found ? 200 : 404, ...)`, each body need only fit one of them. With `validateResponses: 'throw'`, a mismatch in what an exception handler returns is now logged and reported in `onResponse`'s `info.error`.

## 0.3.0

### Minor Changes

- [#13](https://github.com/kiotajs/kiota/pull/13) [`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408) Thanks [@augusito](https://github.com/augusito)! - `container.withScope(work)` starts a scope, runs `work` with it and disposes the scope once `work` returns or throws, for a unit of work such as a job or a database transaction. Give the scope its values in `work` with `scope.value`. If both `work` and disposal fail, both errors are rethrown in an `AggregateError`. The one-transaction recipe now uses it.

- [#16](https://github.com/kiotajs/kiota/pull/16) [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1) Thanks [@augusito](https://github.com/augusito)! - `app.onConfigured(hook)` runs as the app starts, once the configuration is read and the container validated, before the routes go to the engine. Use it to set the engine up from configuration, such as Express middleware that must come before the routes: CORS origins from `app.config`, for example, can now be set up inside a module instead of in `main.ts`.

- [#17](https://github.com/kiotajs/kiota/pull/17) [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2) Thanks [@augusito](https://github.com/augusito)! - Shorter types for route helpers that add a group's routes from a file of their own: `RoutesAt<'/admin'>` (`@kiotajs/core`, prefix first, request and response types optional) and `ExpressRoutes<'/admin'>` (`@kiotajs/express`, with Express's types), both for `Routes<Req, Res, '/admin'>`.

- [#18](https://github.com/kiotajs/kiota/pull/18) [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065) Thanks [@augusito](https://github.com/augusito)! - Check responses against the schemas in a route's `responses`: `new Application(engine, { validateResponses: 'throw' })` fails a request whose body doesn't match the schema documented for its status with `ResponseValidationError` (a 500 unless an exception handler maps it), and `'warn'` logs the mismatch and sends the body anyway. The body is checked as the client gets it, after JSON conversion, so a `Date` is checked as its ISO string. Off by default; meant for tests.

- [#15](https://github.com/kiotajs/kiota/pull/15) [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6) Thanks [@augusito](https://github.com/augusito)! - `start` can check scoped services too. With `new Application(engine, { validateScoped: true })`, it builds each scoped service once in a throwaway scope, disposed right after, with stand-ins for the engine's request and response. Name the keys your interceptors put in each request's scope with `app.scopeValue(key)`, so that they get a stand-in too, and an alias to one counts as resolving. A service that reads a stand-in while it is built is skipped. The same check is `container.validate({ scoped: true, scopeValues })`.

### Patch Changes

- [#21](https://github.com/kiotajs/kiota/pull/21) [`b1a20f5`](https://github.com/kiotajs/kiota/commit/b1a20f53485ee0111f22992d675ada583f6d21c4) Thanks [@augusito](https://github.com/augusito)! - Fixes to the 0.3.0 checks:

  - `validateScoped` no longer hides a real failure that comes together with one caused by a stand-in, such as two dispose hooks failing at once, and reports a declared scope value with multi registrations in the `ValidationError` instead of throwing a `RegistrationError`.
  - `validateResponses` checks a handler's value inside the interceptor chain, so interceptors see a mismatch thrown from `next.handle`; skips a value returned after the handler answered through `call.response`; and in `'warn'` mode logs a body it can't check (such as one with a `BigInt`) instead of failing the request.

## 0.2.1

### Patch Changes

- [#14](https://github.com/kiotajs/kiota/pull/14) [`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f) Thanks [@augusito](https://github.com/augusito)! - Every example in the docs now runs on Node.js 22. They disposed with `await using`, which Node.js 22 can't parse (it
  arrived in Node.js 24), so the unit-of-work recipe and the others crashed there; they now dispose in a `finally`. CI
  runs the examples on plain Node.js 22.13, 24 and 26, without Vitest's compilation. The docs also gain a section on
  dates in API schemas (`z.iso.datetime()` in schemas, `Date` in services) and list `@kiotajs/openapi` in Getting started.

## 0.2.0

### Minor Changes

- [#9](https://github.com/kiotajs/kiota/pull/9) [`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677) Thanks [@augusito](https://github.com/augusito)! - Declare a route's input and documentation in its options:

  - `body`, `query` and `params` schemas are checked before the handler runs (after the interceptors), answering `400` with Problem Details when one fails. The handler gets the checked values, typed from the schemas: `receive()` and `parseQuery()` with no argument return the body and the query, and `params` holds what the `params` schema returned.
  - `summary`, `description`, `tags`, `operationId`, `deprecated`, `hidden`, `responses` and `extensions` document a route without changing how it runs. `group(prefix, options, define)` passes tags, responses and more on to its routes.
  - `app.routes()` lists every route with its full path, input schemas and documentation, for tools such as `@kiotajs/openapi`.
  - A helper that adds a group's routes from another file can be typed with the group's prefix, `Routes<Req, Res, '/shops/:shopId'>`, or a pattern such as ``Routes<Req, Res, `${string}/:shopId`>``, and its handlers see the prefix's parameters. `Routes` has a new `prefix` property, so code that implements `Routes` itself needs one.

## 0.1.2

### Patch Changes

- [#7](https://github.com/kiotajs/kiota/pull/7) [`c8b57a7`](https://github.com/kiotajs/kiota/commit/c8b57a7b650ffc3b6758f0336fa8d32497bf53a5) Thanks [@augusito](https://github.com/augusito)! - Close gaps found building an app on 0.1.1:

  - `HttpError` takes `headers`, sent with its Problem Details response, such as `WWW-Authenticate` on a 401 or `Retry-After` on a 429.
  - An error that an exception handler answers with a 5xx status, such as with `app.exception(Error, 500)`, is still written to the app's log. `HttpError`s thrown on purpose are not logged.
  - `testClient` takes default `headers` for every request, and its responses have a typed `json<T>()`. The new `TestClientResponse` type is exported.

## 0.1.1

### Patch Changes

- [#4](https://github.com/kiotajs/kiota/pull/4) [`45249f6`](https://github.com/kiotajs/kiota/commit/45249f6dd22b4eeda32d6c478eab1b8691a7f8fe) Thanks [@augusito](https://github.com/augusito)! - A configuration value that contains itself now fails with a `ConfigError` naming where, from `readConfig`, `app.config` and `mergeConfig`, instead of a `RangeError` (maximum call stack size exceeded).

## 0.1.0

### Minor Changes

- [`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed) Thanks [@augusito](https://github.com/augusito)! - First release: the DI container and `Application` in `@kiotajs/core`, `ExpressEngine` in `@kiotajs/express`, and `testClient`, `testCall`, `TestEngine` and `engineChecks` in `@kiotajs/testing`.
