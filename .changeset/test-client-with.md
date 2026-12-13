---
'@kiotajs/testing': patch
---

`client.with({ headers })` returns a client for the same app with more default headers, such as an admin's token
beside an anonymous client, and `testCall(...).dispose()` disposes the call's scope without `await using`.
