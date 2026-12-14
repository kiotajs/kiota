---
'@kiotajs/core': minor
'@kiotajs/testing': minor
'@kiotajs/express': minor
---

Add `call.setHeader(name, value)`: a header sent with the request's response, whatever answers it, errors and the 404 included, such as a request id or a CORS header set from an interceptor. A header the response sets itself wins, including one the handler set on `call.response` where the engine has the new optional `HttpEngine.hasHeader` (Express and `TestEngine` do). Invalid names and values, and `content-length`/`transfer-encoding`, throw where set.

Add a logger per request: `call.log`, the app's logger with the fields `call.addLogFields(fields)` added (such as `{ requestId }`) on every line, also in each request's scope under `RequestLog` for scoped services. The app's own per-request lines (trace, and a failure answered with a `5xx`) go through it. `Logger` gains an optional `child(fields)` (pino's), and `withLogFields(log, fields)` adds fields to any logger. `testCall` has a `log` option, `log`, `addLogFields`, `setHeader` and `responseHeaders`. The docs have a request-id recipe.
