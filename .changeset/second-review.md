---
'@kiotajs/core': patch
'@kiotajs/express': patch
'@kiotajs/openapi': patch
'@kiotajs/testing': patch
---

Fixes:

- `app.stop()` on Express no longer waits for a connection that never sent a request, such as one a browser opens ahead of need.
- A reply Express can't send, such as one with a `BigInt` or an invalid header, no longer leaves its status and headers (a `cache-control`, a cookie) on the `500` that answers instead.
- A request refused after part of its body was read, by a handler or a `middleware()` interceptor, no longer blocks the next request on its connection.
- A stream a handler returned, and an interceptor answered over, is closed.
- `middleware()` no longer keeps a request open when the client left before the middleware ran: neither it nor the handler runs then.
- `call.rawBody()` on Express gives a compressed body's bytes as they arrived, not decompressed.
- A route path with text a URL encodes, such as `/café`, matches. For engine authors: a route's `path` has it as `encoded`, and `engineChecks` checks it.
- Async services that need each other, started side by side with `Promise.all`, fail with a `CircularDependencyError` instead of waiting forever.
- An app's own schema named `ProblemDetails` or `ValidationProblem` keeps its name in the OpenAPI document; kiota's gets a number.
- `TestEngine` refuses a JSON body given as `rawBody` that is neither an object nor an array, as Express does.
