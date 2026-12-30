# @kiotajs/fastify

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

### Minor Changes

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

- Updated dependencies [[`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`74f34b2`](https://github.com/kiotajs/kiota/commit/74f34b2c137d70a0dcbb12a5ed9792647bdebf37), [`4befc39`](https://github.com/kiotajs/kiota/commit/4befc394b01f1cc93afcc4f9b2e7d5a16fc6fc0e), [`413b41d`](https://github.com/kiotajs/kiota/commit/413b41dcc13d7646a648aad9b4bcd61579e141c4), [`913f59c`](https://github.com/kiotajs/kiota/commit/913f59cb66025ece2ee60c1b26eed8c0558f0d38), [`d63eb93`](https://github.com/kiotajs/kiota/commit/d63eb9363de4120472ed13518c9b949773e4b13d), [`939d494`](https://github.com/kiotajs/kiota/commit/939d49436393c24136c91094395ede3f7bc5f36e)]:
  - @kiotajs/core@0.14.0

## 0.13.0

### Minor Changes

- [#62](https://github.com/kiotajs/kiota/pull/62) [`b74305d`](https://github.com/kiotajs/kiota/commit/b74305d812bb167cef8b245e297710c56d83054e) Thanks [@augusito](https://github.com/augusito)! - `@kiotajs/fastify` serves an application with Fastify 5: `new Application(new FastifyEngine())`. Routes, bodies, responses and errors behave as they do on Express, and `engine.fastify` takes Fastify's plugins and hooks. See [Fastify engine](https://github.com/kiotajs/kiota/blob/main/docs/fastify.md).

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

- [#68](https://github.com/kiotajs/kiota/pull/68) [`7327e46`](https://github.com/kiotajs/kiota/commit/7327e46d5425a779a9cdc5b73c131a7983c262f1) Thanks [@augusito](https://github.com/augusito)! - **A request over HTTP takes a third to a half less processor time** on `NodeEngine` and Fastify, and about a quarter less on Express: opening its scope, running its interceptors and reading its body do less, and what it leaves behind is freed at once instead of at the next full garbage collection.

  Changed for engine authors: `app.match` returns an `HttpMatch`, whose `params` are the path parameters it returned before. Give it to `app.handle(exchange, match)`, which then doesn't look for the route again.

- Updated dependencies [[`c2d9b85`](https://github.com/kiotajs/kiota/commit/c2d9b85fade65a3b160a1c04f9037aefa404b5f3), [`df4accd`](https://github.com/kiotajs/kiota/commit/df4accdc496015dd6f646b6c84ca86f22235da70), [`d0d6cb2`](https://github.com/kiotajs/kiota/commit/d0d6cb230517fe1621bb841f5b6c68b15fb176c1), [`98301f0`](https://github.com/kiotajs/kiota/commit/98301f08d35e54c1138da6dbf0346e1da86ae654), [`7327e46`](https://github.com/kiotajs/kiota/commit/7327e46d5425a779a9cdc5b73c131a7983c262f1), [`0e4fd1c`](https://github.com/kiotajs/kiota/commit/0e4fd1c747c15d3ad21529280f96888fd00fce01)]:
  - @kiotajs/core@0.13.0
