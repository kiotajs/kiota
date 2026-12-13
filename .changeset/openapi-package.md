---
'@kiotajs/openapi': minor
---

New package: `@kiotajs/openapi` builds an OpenAPI 3.1 document from an app's routes, their declared `body`, `query` and `params` schemas and their documentation (`summary`, `tags`, `responses`...), converting schemas with Standard JSON Schema (Zod 4 implements it). `openapi(options)` is a module that builds the document as the app starts and serves it at `/openapi.json`; `buildOpenApi(app.routes(), options)` returns it.
