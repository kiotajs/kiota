---
'@kiotajs/core': patch
---

A scoped factory with a `dispose` hook that gets its object from a pool, such as `pool.connect()`, gives it back each time. Only the first scope that got an object disposed it, so later requests never returned it and the pool ran out.
