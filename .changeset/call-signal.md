---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
---

Add `call.signal`: an `AbortSignal` that aborts when the client goes away before the response is complete, so handlers can pass it to `fetch` or a database driver and stop slow work. An error that is the signal's reason ends the request quietly (not logged as a failure, not left to the engine; `onResponse` gets it with no status). Engines provide it through the new optional `HttpEngine.signal(request, response)`; `ExpressEngine` aborts on a connection closed before the response finished (including by `stop({ timeout })`), and `TestEngine.call` and `testCall` take a `signal` option. `engineChecks` checks it for engines that have it.
