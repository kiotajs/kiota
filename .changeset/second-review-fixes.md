---
'@kiotajs/core': patch
'@kiotajs/express': patch
'@kiotajs/fastify': patch
'@kiotajs/openapi': patch
'@kiotajs/testing': patch
---

Fix what a review of the whole source found:

- On Fastify, a request whose handler rejected with `undefined` (`Promise.reject()`) was never answered, nor logged. It is a `500` now.
- On Express, a handler that threw `undefined`, `null` or another falsy value, `'route'` or `'router'` passed the request on to later middleware, or a `404`, and nothing was logged. It is a `500` now.
- On Fastify, response hooks get the error of a stream whose first chunk is an object.
- `{ override: true }` is refused after `container.build()`, `app.start()` or `getAll()` too, as it was after `get()`.
- An OpenAPI document gives a named string schema (`z.string().meta({ id })`) as `text/plain`, as it is sent, and describes routes whose paths differ only in parameter names as one path, with the first one's names.
- `engineChecks` has a check that a thrown value that is no `Error` is reported.
