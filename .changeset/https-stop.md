---
'@kiotajs/express': patch
---

`stop` no longer waits, until its timeout, for an HTTPS connection that has sent no request, such as one a browser opens ahead of need.
