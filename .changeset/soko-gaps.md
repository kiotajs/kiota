---
'@kiotajs/core': patch
'@kiotajs/testing': patch
---

Close gaps found building an app on 0.1.1:

- `HttpError` takes `headers`, sent with its Problem Details response, such as `WWW-Authenticate` on a 401 or `Retry-After` on a 429.
- An error that an exception handler answers with a 5xx status, such as with `app.exception(Error, 500)`, is still written to the app's log. `HttpError`s thrown on purpose are not logged.
- `testClient` takes default `headers` for every request, and its responses have a typed `json<T>()`. The new `TestClientResponse` type is exported.
