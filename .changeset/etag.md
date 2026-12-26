---
'@kiotajs/core': minor
---

`etag()` is an interceptor that sends an `ETag` with each `200` answer to a `GET`, and a `304` without a body to a client that has it already: `catalog.intercept(etag())`. A tag of your own, from a `reply` or `call.setHeader`, is kept.
