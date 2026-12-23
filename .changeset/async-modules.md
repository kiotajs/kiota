---
'@kiotajs/core': patch
'@kiotajs/express': patch
'@kiotajs/testing': patch
---

Refuse async modules and fix three smaller faults:

- `install` and `group` throw for an `async` module or group function. Nothing waited for one, so what it added after an `await`, such as an interceptor that guards the group, was missed.
- `app.stop()` awaited in an `onStopping` or `onStopped` hook rejects instead of hanging.
- On Express, a wildcard parameter no longer includes the path's trailing slash: `/files/a/` gives `/files/*rest` the value `a`, as on `TestEngine`. `engineChecks` checks it.
- Adding many routes is faster.
