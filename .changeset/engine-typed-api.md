---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/openapi': minor
'@kiotajs/testing': minor
---

**Breaking:** a smaller, more general setup API.

- `onConfigured` is gone. Use `onStart`: it runs once the configuration is read, and `ExpressEngine` now mounts the routes (in a router of its own) as it starts listening, after the start hooks, so Express middleware an `onStart` hook adds still runs before every route.
- Modules, setups, apps and routes are typed by their engine alone: `Module<E>`, `ApplicationSetup<E>`, `Application<E>` and `Routes<Prefix, E>` (prefix first; both default to any engine). `RequestOf<E>` and `ResponseOf<E>` give an engine's request and response types. `RoutesAt` is removed (write `Routes<'/admin'>`), and `RoutesOf<Req, Res, Prefix>` is the old `Routes<Req, Res, Prefix>`. `ExpressModule` is `Module<ExpressEngine>` and `ExpressRoutes<Prefix>` is `Routes<Prefix, ExpressEngine>`; `openapi<E>()` takes the engine type.
- `strictReturns`, `Register` and `ExtraFields` are removed. The compile-time check of handler returns is unchanged otherwise; catch extra fields with strict response schemas (`z.strictObject`) and `validateResponses` in tests.
- The default logger is `console` under `NODE_ENV=test` too, so a failing request says why. Pass `testLogger()` to keep tests quiet.
