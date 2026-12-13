# @kiotajs/core

## 0.3.0

### Minor Changes

- [#13](https://github.com/kiotajs/kiota/pull/13) [`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408) Thanks [@augusito](https://github.com/augusito)! - `container.withScope(work)` starts a scope, runs `work` with it and disposes the scope once `work` returns or throws, for a unit of work such as a job or a database transaction. Give the scope its values in `work` with `scope.value`. If both `work` and disposal fail, both errors are rethrown in an `AggregateError`. The one-transaction recipe now uses it.

- [#16](https://github.com/kiotajs/kiota/pull/16) [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1) Thanks [@augusito](https://github.com/augusito)! - `app.onConfigured(hook)` runs as the app starts, once the configuration is read and the container validated, before the routes go to the engine. Use it to set the engine up from configuration, such as Express middleware that must come before the routes: CORS origins from `app.config`, for example, can now be set up inside a module instead of in `main.ts`.

- [#17](https://github.com/kiotajs/kiota/pull/17) [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2) Thanks [@augusito](https://github.com/augusito)! - Shorter types for route helpers that add a group's routes from a file of their own: `RoutesAt<'/admin'>` (`@kiotajs/core`, prefix first, request and response types optional) and `ExpressRoutes<'/admin'>` (`@kiotajs/express`, with Express's types), both for `Routes<Req, Res, '/admin'>`.

- [#18](https://github.com/kiotajs/kiota/pull/18) [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065) Thanks [@augusito](https://github.com/augusito)! - Check responses against the schemas in a route's `responses`: `new Application(engine, { validateResponses: 'throw' })` fails a request whose body doesn't match the schema documented for its status with `ResponseValidationError` (a 500 unless an exception handler maps it), and `'warn'` logs the mismatch and sends the body anyway. The body is checked as the client gets it, after JSON conversion, so a `Date` is checked as its ISO string. Off by default; meant for tests.

- [#15](https://github.com/kiotajs/kiota/pull/15) [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6) Thanks [@augusito](https://github.com/augusito)! - `start` can check scoped services too. With `new Application(engine, { validateScoped: true })`, it builds each scoped service once in a throwaway scope, disposed right after, with stand-ins for the engine's request and response. Name the keys your interceptors put in each request's scope with `app.declareScopeValue(key)`, so that they get a stand-in too, and an alias to one counts as resolving. A service that reads a stand-in while it is built is skipped. The same check is `container.validate({ scoped: true, scopeValues })`.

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
