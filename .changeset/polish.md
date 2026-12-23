---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
---

**Unmatched methods answer `405`.** A request for a path that has routes, but none for its method, is answered `405` with an `Allow` header, through the app's interceptors and exception handlers. It was a `404`.

**`container.build()` starts async singletons together.** Startup takes as long as the slowest chain of them rather than the sum. Failures are still reported in registration order.

Breaking renames:

- `container.validate()` is `container.build()`, since it builds every singleton. `ContainerValidationError` is `ContainerBuildError`, `ValidateOptions` is `BuildOptions` and `ValidationFailure` is `BuildFailure`.
- `app.scopeValue(key)` is `app.declareScopeValue(key)`, since it declares a value and sets none.
- `engine.app` is `engine.express` on `ExpressEngine`, and so is its option: `new ExpressEngine({ express: express() })`.

Breaking: **a container key is a class or a `Token`**. Strings and symbols carried no type, so `get<number>('port')` compiled whatever `'port'` held. Replace `'port'` with `const Port = new Token<number>('port')`.
