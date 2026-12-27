---
'@kiotajs/core': patch
---

An interceptor that passes on a `Proxy` of the call is heard on routes with a `body`, `query` or `params` schema too: the handler got the request's own `headers`, `query`, `client` and `signal`, and not what the proxy gives.
