---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
---

Add `call.rawBody()`: the request body's bytes exactly as they arrived (empty for no body), such as to check a webhook's signature, next to the parsed body `receive` reads. Engines give them through the new optional `HttpEngine.readRawBody`; without it, or when the engine kept no bytes, `rawBody` rejects with an `ApplicationError`. `ExpressEngine`'s default app keeps the bytes of the JSON bodies it parses, and `keepRawBody`, a body parser's `verify` option, does the same for an app you pass (`express.json`, `express.urlencoded`, `express.text`); a `Buffer` body from `express.raw()` is returned as is. `TestEngine` and `testCall` take a `rawBody` option, and default to the body as a client would send it. The docs have a webhook recipe.
