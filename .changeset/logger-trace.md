---
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

Add a `trace` level to `Logger`, and trace what the app does. This is a breaking change for anyone who implements `Logger`: add a `trace` method, and preferably `isLevelEnabled(level)`, which the app asks before building a trace line.

At `trace`, the app logs each request's matched route, what happened to an error, and its status and duration, plus the steps of starting and stopping. The default logger is now `consoleLogger()` (new), which writes `debug` and above to `console`, so tracing is off; use `consoleLogger({ level: 'trace' })` to see it. It sends `trace` to `console.debug`, never `console.trace`. `LogLevel` moves to `@kiotajs/core`. `testLogger()` records `trace` with the new `level: 'trace'` option, and has `isLevelEnabled`.
