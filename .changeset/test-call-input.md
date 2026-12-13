---
'@kiotajs/testing': minor
---

`testCall` takes a route's input schemas as `input`, so that `receive()` and `parseQuery()` with no argument check the body and query as a request would, and a handler of a route that declares its input can be unit tested.
