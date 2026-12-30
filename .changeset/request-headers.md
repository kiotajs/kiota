---
'@kiotajs/core': patch
---

On Node.js, reading one of a request's headers, such as `call.headers.get('authorization')`, no longer copies them all first. A browser sends about 16: a `GET` from one to a route that checks a token takes about a fifth less processor time.
