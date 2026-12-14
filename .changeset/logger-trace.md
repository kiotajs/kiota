---
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

Add a `trace` level to `Logger`, below `debug`. This is a breaking change for anyone who implements `Logger`: add a `trace` method, mapped to your library's `trace` level or to `debug`. The default logger is no longer `console` itself but an object that writes to it, sending `trace` to `console.debug`, since `console.trace` prints a stack trace. `testLogger()` records `trace` entries, accepts `print: 'trace'`, and prints them with `console.debug`.
