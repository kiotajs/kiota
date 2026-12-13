---
'@kiotajs/core': patch
---

A configuration value that contains itself now fails with a `ConfigError` naming where, from `readConfig`, `app.config` and `mergeConfig`, instead of a `RangeError` (maximum call stack size exceeded).
