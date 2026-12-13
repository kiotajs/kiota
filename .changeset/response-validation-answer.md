---
'@kiotajs/core': minor
---

With `validateResponses: 'throw'`, a mismatch is now answered with a `500` whose Problem Details name it (`detail`, `route`, and each issue under `errors`), so a failing test shows why, and it is logged. Like an `HttpError`, it goes only to an exception handler for `ResponseValidationError`, not to a catch-all such as `exception(Error, 500)`. It used to go to the engine.
