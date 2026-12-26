---
'@kiotajs/core': minor
'@kiotajs/testing': patch
---

`logMethods(write)` makes the methods of a `Logger` from one function, which gets each line's level, fields and message, so a wrapper around a library, or around another logger, no longer has to tell `log.info(message)` from `log.info(fields, message)` itself: `const log: Logger = logMethods((level, fields, message) => { ... })`.
