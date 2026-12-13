---
'@kiotajs/core': minor
---

Check responses against the schemas in a route's `responses`: `new Application(engine, { validateResponses: 'throw' })` fails a request whose body doesn't match the schema documented for its status with `ResponseValidationError` (a 500 unless an exception handler maps it), and `'warn'` logs the mismatch and sends the body anyway. The body is checked as the client gets it, after JSON conversion, so a `Date` is checked as its ISO string. Off by default; meant for tests.
