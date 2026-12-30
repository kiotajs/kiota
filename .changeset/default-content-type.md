---
'@kiotajs/core': patch
---

Binary bodies and streams sent with a success the route doesn't document no longer take the `contentType` of a `default` response that has a schema, since nothing checks that they are what it describes. A `reply(206, bytes)` could go out as `application/problem+json`.
