---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/openapi': minor
'@kiotajs/testing': minor
---

Breaking: what a route declares means the same on every engine, in every mode and in the OpenAPI document.

**One path syntax.** A route path is made of literal segments, `:name` for a whole segment and a last `*name`. Any other, such as `/users{/:id}` or `/files/:name.json`, is refused when the route is added, on every engine. Add a route for each form of an optional path, and take a segment apart in the handler. `ExpressEngine` refuses an app with `case sensitive routing` or `strict routing` on.

**Documentation goes under `docs`.** `{ summary: 'List orders', tags: ['orders'] }` is now `{ docs: { summary: 'List orders', tags: ['orders'] } }`, on routes and groups. `responses` stays beside `body`, `query` and `params`, since kiota checks it. The old place is refused with a message that says so. `app.routes()` lists `docs` the same way.

**One rule for responses.** `responses: 'strip'` is gone: use `'warn'` in production. `'warn'` and `'throw'` send the same bytes, what the schema returns, so defaults and transforms are applied and unlisted fields dropped. A `ResponseValidationError` is now an ordinary error: exception handlers, a catch-all included, can answer it, and one nobody answers goes to the engine, so `TestEngine` rejects with it and Express sends a `500` that says nothing about your schemas.

**`service(...)` handlers are checked too.** What a handler class returns must fit the route's `responses`, as for a function.

**`toJsonSchema` is an option of `@kiotajs/openapi` only.** The app's option and `app.toJsonSchema` are gone, and `JsonSchema` and `JsonSchemaConverter` are exported from `@kiotajs/openapi`.

For engine authors: `route.path` is parsed, `{ text, segments }`. `@kiotajs/core/engine` exports `parsePath`, and `matchPath` takes a parsed path; `isPlainPath` is gone. It also exports `logLevels`.
