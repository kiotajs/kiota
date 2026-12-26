---
'@kiotajs/core': minor
'@kiotajs/express': patch
'@kiotajs/fastify': patch
'@kiotajs/testing': patch
---

**A request over HTTP takes a third to a half less processor time** on `NodeEngine` and Fastify, and about a quarter less on Express: opening its scope, running its interceptors and reading its body do less, and what it leaves behind is freed at once instead of at the next full garbage collection.

Changed for engine authors: `app.match` returns an `HttpMatch`, whose `params` are the path parameters it returned before. Give it to `app.handle(exchange, match)`, which then doesn't look for the route again.
