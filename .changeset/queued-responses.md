---
'@kiotajs/core': patch
'@kiotajs/express': patch
---

- A request that a client sent without waiting for the answer to its previous one on the same connection now ends when the client goes away: its `call.signal` aborts, its response hooks run and its scope is disposed. On Express, all of that never happened if the previous answer was still to come.
- A `204`, `205` or `304` is sent without the body returned with it, on every engine: a stream returned with a `205` was sent on Express.
