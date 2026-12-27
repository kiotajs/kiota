---
'@kiotajs/core': patch
---

A handler that isn't async and returns one of several things, such as an `HttpError` or a body, now compiles on a route with `responses`. Some correct ones were refused and some wrong ones missed: each thing it may return is checked on its own now, as for an async handler.
