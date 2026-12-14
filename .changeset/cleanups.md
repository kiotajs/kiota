---
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

**Breaking:** two small cleanups.

- `validateScoped` and `validateResponses` move under one `checks` option: `new Application(engine, { checks: { scoped: true, responses: 'throw' } })`. `ApplicationChecks` types it.
- `testClient(app, { headers })` is removed: `(await testClient(app)).with({ headers })` does the same, and `with` was already the way to add an identity.
