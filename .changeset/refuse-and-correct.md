---
'@kiotajs/core': minor
---

Corrections that make mistakes fail early.

**Unknown route and group options are refused.** `{ summary: 's', intercepts: [auth] }` used to compile and serve the route without its interceptor. Adding such a route or group now throws, naming the closest option.

**A failed `start` can't hang.** Its cleanup now waits at most `stopTimeout` for requests in flight, and an error during it is logged. `app.stop()` called by a start or ready hook rejects with an `ApplicationError`, where awaiting it used to wait forever: throw from the hook to stop the app.

**Returned streams and `Blob`s are refused.** They used to go out as a `200` with their internal state as JSON. Send them through `call.response` and return `responded`.

**`HttpError` takes a `type`.** `new HttpError(409, 'Sold out', { type: 'https://example.com/problems/out-of-stock' })` sends it as the Problem Details' `type`, which is `about:blank` otherwise.

**Fewer false duplicates.** `/files/:name.json` and `/files/:name.xml`, or `/:from-:to` and `/:id`, no longer count as the same route.

Requests are also cheaper: a scope's values no longer record where they were set, so errors about them have no `sites` entry for them.
