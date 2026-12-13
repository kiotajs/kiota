---
'@kiotajs/openapi': patch
---

`openapi()` takes `intercept`, interceptors for the document's route only, so a document such as an admin API's can
sit behind authentication. `prefix: '/admin'` (on `openapi()` and `buildOpenApi`) describes only the routes under a
path prefix, as a shorthand for `include`.
