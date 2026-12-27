---
'@kiotajs/core': patch
'@kiotajs/express': patch
'@kiotajs/fastify': patch
'@kiotajs/openapi': patch
'@kiotajs/testing': patch
---

A request with a JSON body that a schema checks takes about 10% less processor time, most when nothing around it reads `call.headers` and the route has no interceptors. An engine of your own can gain from it too, with the new, optional `requestHeader(name)` of its exchange. One that extends `NodeExchange` and has `headers` of its own must have its own `requestHeader` too.
