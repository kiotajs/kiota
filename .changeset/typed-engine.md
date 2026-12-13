---
'@kiotajs/core': minor
'@kiotajs/express': minor
---

A module sees the app's engine with its own type: `Application`, `ApplicationSetup` and `Module` take the engine as a third type parameter, and `ExpressModule`'s `app.engine` is the `ExpressEngine`, so a module can add Express middleware with `app.engine.app.use(...)` instead of being handed the engine.

This is a type-only breaking change: an `ExpressModule` now installs only on an app typed with the `ExpressEngine`, as `new Application(new ExpressEngine())` is. Code that types the app as `Application<Request, Response>` needs `Application<Request, Response, ExpressEngine>` to install one.
