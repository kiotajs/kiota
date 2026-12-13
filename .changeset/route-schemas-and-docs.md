---
'@kiotajs/core': minor
---

Declare a route's input and documentation in its options:

- `body`, `query` and `params` schemas are checked before the handler runs (after the interceptors), answering `400` with Problem Details when one fails. The handler gets the checked values, typed from the schemas: `receive()` and `parseQuery()` with no argument return the body and the query, and `params` holds what the `params` schema returned.
- `summary`, `description`, `tags`, `operationId`, `deprecated`, `hidden`, `responses` and `extensions` document a route without changing how it runs. `group(prefix, options, define)` passes tags, responses and more on to its routes.
- `app.routes()` lists every route with its full path, input schemas and documentation, for tools such as `@kiotajs/openapi`.
- A helper that adds a group's routes from another file can be typed with the group's prefix, `Routes<Req, Res, '/shops/:shopId'>`, or a pattern such as ``Routes<Req, Res, `${string}/:shopId`>``, and its handlers see the prefix's parameters. `Routes` has a new `prefix` property, so code that implements `Routes` itself needs one.
