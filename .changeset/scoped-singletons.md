---
'@kiotajs/core': patch
---

A scoped factory with a `dispose` hook that returns a singleton no longer disposes it. When the singleton had no way of its own to be disposed, the hook ran at the end of every scope, such as each request, so it closed a client that they all share.

**If you rely on such a hook** after each request, for example to commit a transaction or flush a buffer on a shared object, it no longer runs. Have the scoped factory return an object of its own, such as `{ db: r.get(Database) }`, whose hook runs at the end of every scope. Only 0.17.0 ran the hook for a singleton every time; earlier versions ran it once.
