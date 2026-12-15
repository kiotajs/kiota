---
'@kiotajs/express': minor
---

Add `middleware(...handlers)`: Express middleware as an interceptor, for a group's `intercept` or a route's `intercept` option, so it runs for those routes only, with no paths to repeat. `next()` goes on to the handler; `next(error)`, a throw or a rejected promise goes to the app's exception handlers (an `HttpError` is answered as Problem Details, and an Express-style `4xx` error, such as `express.json()`'s, becomes an `HttpError` with its status); middleware that answers itself, such as a rate limiter's `429`, answers the request. `next('route')` and `next('router')` are errors.
