# @kiotajs/testing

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

### Minor Changes

- [#22](https://github.com/kiotajs/kiota/pull/22) [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967) Thanks [@augusito](https://github.com/augusito)! - `testLogger(options?)`: a logger that records what an app logs, as `entries` (with each call's data) and `lines(level?)`, for a test to check; `{ print: 'warn' }` also writes warnings and errors to the console.

### Patch Changes

- Updated dependencies [[`91e24c9`](https://github.com/kiotajs/kiota/commit/91e24c90abcb2760a9361fcd6e5c1c246ee3b96a), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967)]:
  - @kiotajs/core@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408), [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1), [`b1a20f5`](https://github.com/kiotajs/kiota/commit/b1a20f53485ee0111f22992d675ada583f6d21c4), [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2), [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065), [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6)]:
  - @kiotajs/core@0.3.0

## 0.2.1

### Patch Changes

- [#14](https://github.com/kiotajs/kiota/pull/14) [`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f) Thanks [@augusito](https://github.com/augusito)! - `client.with({ headers })` returns a client for the same app with more default headers, such as an admin's token
  beside an anonymous client, and `testCall(...).dispose()` disposes the call's scope without `await using`.
- Updated dependencies [[`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f)]:
  - @kiotajs/core@0.2.1

## 0.2.0

### Minor Changes

- [#12](https://github.com/kiotajs/kiota/pull/12) [`47e2849`](https://github.com/kiotajs/kiota/commit/47e284900725b4a644f3562b85d19eaa6cfbda17) Thanks [@augusito](https://github.com/augusito)! - `testCall` takes a route's input schemas as `input`, so that `receive()` and `parseQuery()` with no argument check the body and query as a request would, and a handler of a route that declares its input can be unit tested.

### Patch Changes

- Updated dependencies [[`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677)]:
  - @kiotajs/core@0.2.0

## 0.1.2

### Patch Changes

- [#7](https://github.com/kiotajs/kiota/pull/7) [`c8b57a7`](https://github.com/kiotajs/kiota/commit/c8b57a7b650ffc3b6758f0336fa8d32497bf53a5) Thanks [@augusito](https://github.com/augusito)! - Close gaps found building an app on 0.1.1:

  - `HttpError` takes `headers`, sent with its Problem Details response, such as `WWW-Authenticate` on a 401 or `Retry-After` on a 429.
  - An error that an exception handler answers with a 5xx status, such as with `app.exception(Error, 500)`, is still written to the app's log. `HttpError`s thrown on purpose are not logged.
  - `testClient` takes default `headers` for every request, and its responses have a typed `json<T>()`. The new `TestClientResponse` type is exported.

- Updated dependencies [[`c8b57a7`](https://github.com/kiotajs/kiota/commit/c8b57a7b650ffc3b6758f0336fa8d32497bf53a5)]:
  - @kiotajs/core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`45249f6`](https://github.com/kiotajs/kiota/commit/45249f6dd22b4eeda32d6c478eab1b8691a7f8fe)]:
  - @kiotajs/core@0.1.1

## 0.1.0

### Minor Changes

- [`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed) Thanks [@augusito](https://github.com/augusito)! - First release: the DI container and `Application` in `@kiotajs/core`, `ExpressEngine` in `@kiotajs/express`, and `testClient`, `testCall`, `TestEngine` and `engineChecks` in `@kiotajs/testing`.

### Patch Changes

- Updated dependencies [[`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed)]:
  - @kiotajs/core@0.1.0
