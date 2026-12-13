---
'@kiotajs/core': minor
'@kiotajs/express': minor
---

Shorter types for route helpers that add a group's routes from a file of their own: `RoutesAt<'/admin'>` (`@kiotajs/core`, prefix first, request and response types optional) and `ExpressRoutes<'/admin'>` (`@kiotajs/express`, with Express's types), both for `Routes<Req, Res, '/admin'>`.
