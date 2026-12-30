---
'@kiotajs/core': patch
---

On routes with a `body`, `query` or `params` schema, a `Proxy` of the call that hides symbols or wraps objects no longer fails the request with a `TypeError`. What the handler writes to a member with a getter and a setter goes through the proxy too: the value was lost.
