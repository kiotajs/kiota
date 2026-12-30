---
'@kiotajs/core': patch
---

An object that a scope had as a value of its own is given back when later scopes get it from a pool. A scoped factory that returned it in the first scope left it marked as owned, so its `dispose` hook never ran for it again.
