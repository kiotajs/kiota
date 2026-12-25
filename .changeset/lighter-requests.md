---
'@kiotajs/core': patch
---

A request costs the app less CPU and memory: what a request leaves behind is freed by the next small garbage collection instead of the next full one, and opening its scope makes fewer collections.
