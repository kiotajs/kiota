---
'@kiotajs/core': minor
'@kiotajs/openapi': minor
---

`app.config(key)` with a key already registered with the same schema and section now does nothing, so modules that share settings can each register them; another schema or section still throws. Routes and groups take a `security` option (OpenAPI security requirements, such as `[{ bearerAuth: [] }]`, or `[]` for a public route; a route's replaces its group's), which `@kiotajs/openapi` documents on each operation; `SecurityRequirement` is its type. The docs show typing an `inject` interceptor kept in a variable, and multi registrations for lists that several modules add to.
