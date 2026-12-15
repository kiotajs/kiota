# @kiotajs/core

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

- [#27](https://github.com/kiotajs/kiota/pull/27) [`950884f`](https://github.com/kiotajs/kiota/commit/950884f184fcd9ae8d2870f4aebd7bd4ca40f7a4) Thanks [@augusito](https://github.com/augusito)! - `inject(keys, fn)`: a function handler or interceptor that names the services it takes, so `start` checks them as it checks `service()` keys. Each request resolves them from its scope, in order, and passes them before the call (and `next`): `app.get('/products', inject([ProductService], (products, call) => ...))`. Classes and tokens type their argument; the call is typed from the route and the typed return check still applies. A key that is neither registered nor a scope value (the engine's request and response, or one named with `app.declareScopeValue`) fails `start` with "Routes use services that are not registered". A function handler on a route without options also gets its call typed now when it is made by a call such as `inject(...)`.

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
