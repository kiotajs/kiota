---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
'@kiotajs/openapi': minor
---

Breaking: a cleanup of the API before 1.0. Each change below says how to move to it.

**Route input is on `call.input`.** What a route's `body`, `query` and `params` schemas return is now on `call.input.body`, `call.input.query` and `call.input.params`, typed from the schemas and checked before the handler runs. `call.params` always holds the path's strings. Reading without a route schema is renamed: `call.receive(schema)` is `call.readBody(schema)` and `call.parseQuery(schema)` is `call.readQuery(schema)`. `call.param(name, schema)` is gone: use `call.param(name)` for the string, or a route `params` schema.

**Types take the engine.** `Call`, `RequestHandler`, `Interceptor`, `InterceptorFunction`, `HandlerFunction`, `ExceptionHandler`, `ResponseHook` and `RouteOptions` take one engine type, such as `Call<ExpressEngine>`, instead of request and response types. Leave it out for code that works on any engine. `RoutesOf` is gone: use `Routes<Prefix, E>`.

**Engines get one object per request.** `HttpEngine` keeps `request`, `response`, `route`, `fallback`, `start` and `stop`. The per-request methods (`readRequest`, `readBody`, `readRawBody`, `signal`, `respond`, `headersSent`, `hasHeader`, `statusCode`, `finished`) moved to the new `EngineExchange`, which an engine passes to `EngineRoute.handle(exchange)` and the fallback's `handle(exchange)`. They take no request or response argument. `start` resolves with a `ListenAddress` (`{ host, port }`); the app adds `url`. Only engine authors need to change anything.

**Exception handlers on groups.** `group.exception(Type, handler)` answers errors from that group's routes only, before the app's handlers. An `exception()` call in a module installed with `group.install(module)` now goes to the group, not the app.

**Replacing a registration is explicit.** `new Container({ onConflict: 'keep-first' })` is gone, and `new Container()` takes no options. Register the replacement with `{ override: true }` instead, such as `container.value(Clock, fixedClock, { override: true })`; it is refused once the container has resolved services. A duplicate registration without it still throws, now with a hint.

**Classes with constructor arguments.** `container.class(ctor, deps, options?)` and `class(key, ctor, deps, options?)` register a class built with the services its keys name, one per constructor parameter in order: `.class(SignupService, [Mailer, Clock])` in place of `.factory(SignupService, (r) => new SignupService(r.get(Mailer), r.get(Clock)))`. TypeScript checks each key against its parameter. `validate()` checks the keys of the services it doesn't build too (transient ones, and scoped ones without `scoped: true`). `class(ctor)` on a class whose constructor takes arguments now throws instead of calling it with none.

**Config only through `ConfigKey`.** `app.config(key, schema, options)` is gone: make a key with `new ConfigKey(description, schema, options)` and pass it to `app.config(key)`. `ConfigSchema` is folded into `Schema`.

**Smaller renames and removals.**

- `addressUrl(address)` is gone: `app.start()` and `onReady` hooks get an `EngineAddress` with `url`.
- `app.declareScopeValue(key)` is `app.scopeValue(key)`.
- `readParam`, `readQuery` and `validateBody` are no longer exported: use the `call` methods.
- Types that only described other types are no longer exported: `SchemaIssue`, `SchemaResult`, `Injected`, `CallParams`, `InputOf`, `JoinPath`, `ParamName`, `ParseQuery`, `Receive`, `RouteHandler`, `RouteParams`, `SchemaOutput`, `CheckReturn` and `JsonOf`.
- In `@kiotajs/testing`, `testCall` takes the checked values as `input`, and `Startable` is no longer exported.
