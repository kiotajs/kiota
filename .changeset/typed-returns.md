---
'@kiotajs/core': minor
---

Handlers are type-checked against their route's `responses`: a plain value against the `200` schema and `reply(status, body)` against its status's schema, as JSON sends them (a `Date` as its ISO string). A handler that doesn't fit fails to compile; one typed to return `unknown` opts out. `reply` now returns `Reply<Status, Body>`. This is a type-only breaking change for routes whose handlers send what their `responses` don't document.
