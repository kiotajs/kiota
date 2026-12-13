---
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

Routes can declare their input in their options: `body`, `query` and `params` schemas are checked before the handler runs, and the handler gets them typed, from `receive()` and `parseQuery()` with no argument and as `params`. Routes and groups can also carry documentation (`summary`, `tags`, `responses` and more; `group(prefix, options, define)`), and `app.routes()` lists every route with its full path, input and documentation, for tools such as an OpenAPI generator. Route helpers can now be typed with their group's prefix, `Routes<Req, Res, '/shops/:shopId'>` or a pattern such as `` `${string}/:shopId` ``, and `Routes` has a `prefix` property. `testCall` takes the route's schemas as `input`, so handlers that use them can be unit tested.
