---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
---

Breaking: every request now goes through the app from start to end, and engines agree on more.

**Bodies are read when the app asks.** `ExpressEngine` no longer installs `express.json()`. It parses a JSON body the first time a `body` schema or `call.readBody` needs it, after the interceptors. A malformed or too large body is an `HttpError` that your interceptors' headers, exception handlers and `onResponse` hooks see; a request answered `401` or `404` never has its body parsed. `call.request.body` is `undefined` unless Express middleware of your own set it: use a `body` schema or `call.readBody`. `call.rawBody()` works for any content type, with nothing to set up.

**Errors from Express go through the app too.** A client error (`4xx`, or an `HttpError`) from Express or its middleware, such as for a malformed path, reaches the app's interceptors, exception handlers and hooks, as a request no route matched does.

**Repeated headers.** `call.appendHeader(name, value)` adds a value beside the others, such as a second cookie. Header values in `reply` and `HttpError` may be arrays. `call.responseHeaders` of `testCall` and `TestResponse.headers` may then hold arrays.

**Streams.** A handler can return a readable stream (Node.js or web) or a `Blob`, and it is sent as its bytes. It used to go out as a `200` with its internal state as JSON.

**`HEAD`.** `TestEngine` answers `HEAD` with a `GET` route, as Express does, and every engine must.

**A rethrown error reaches the next handler.** An `exception` handler that rethrows its error passes it to a less specific one at the same level, such as a catch-all for `Error`.

For engine authors: `readBody` and `readRawBody` are called only when asked for and may reject with an `HttpError`; `fallback`'s handler takes an optional `HttpError`; `getHeader(name)` replaces `hasHeader(name)`; `respond` must send streams, `Blob`s and array headers. `createCall` returns `headers()`. `engineChecks` covers all of it, and more.

On Deno, `ExpressEngine` no longer leaves a connection stuck after a request whose body nobody read, and `stop` no longer waits forever for one that carried a streamed response.
