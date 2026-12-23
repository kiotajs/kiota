---
'@kiotajs/core': minor
---

`exception(type, status)` takes the problem's `type` and `title` as options, so clients can tell apart errors with the same status: `app.exception(PricesChangedError, 422, { type: 'https://example.com/problems/prices-changed' })`.
