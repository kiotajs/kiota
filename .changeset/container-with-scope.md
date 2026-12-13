---
'@kiotajs/core': minor
---

`container.withScope(work)` starts a scope, runs `work` with it and disposes the scope once `work` returns or throws, for a unit of work such as a job or a database transaction. Give the scope its values in `work` with `scope.value`. If both `work` and disposal fail, both errors are rethrown in an `AggregateError`. The one-transaction recipe now uses it.
