---
'@kiotajs/core': minor
---

`onResponseMismatch` can be a function, `(error, body, call) => ...`, that decides what a response that doesn't match its schema does: throw (or return) the error to fail the request, or return what to send instead. So an app can fail a read, and answer a change that is already saved without sending the wrong body. `'warn'` now logs to the request's logger, with its fields.
