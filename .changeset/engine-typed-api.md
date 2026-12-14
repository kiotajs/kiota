---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/openapi': minor
'@kiotajs/testing': minor
---

**Breaking:** a smaller, more general setup API.

- `onConfigured` is gone. Use `onStart`: it runs once the configuration is read, and `ExpressEngine` now adds the routes to the Express app as it starts listening, after the start hooks, so Express middleware an `onStart` hook adds still runs before every route. A path Express can't read still fails before the start hooks run. Express error handlers go in an `onReady` hook, or after `start` resolves.
- Modules, setups, apps and routes are typed by their engine alone: `Module<E>`, `ApplicationSetup<E>`, `Application<E>` and `Routes<Prefix, E>` (prefix first; both default to any engine). `RequestOf<E>` and `ResponseOf<E>` give an engine's request and response types. `RoutesAt` is removed (write `Routes<'/admin'>`), and `RoutesOf<Req, Res, Prefix>` is the old `Routes<Req, Res, Prefix>`. `ExpressModule` is `Module<ExpressEngine>` and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`; `openapi<E>()` takes the engine type. `prefix` is typed `string` on the app and in modules.
- `strictReturns`, `Register` and `ExtraFields` are removed. The compile-time check of handler returns is unchanged otherwise; catch extra fields with strict response schemas (`z.strictObject`) and `checks: { responses: 'throw' }` in tests.
- The default logger is `console` under `NODE_ENV=test` too, so a failing request says why. Pass `testLogger()` to keep tests quiet.
