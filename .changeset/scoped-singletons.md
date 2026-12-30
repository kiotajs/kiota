---
'@kiotajs/core': patch
---

A scoped factory with a `dispose` hook that returns a singleton no longer disposes it. When the singleton had no way of its own to be disposed, the hook ran at the end of every scope, such as each request, so it closed a client that they all share.
