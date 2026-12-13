---
'@kiotajs/core': patch
---

The compile-time check of handler returns no longer rejects bodies that fit: properties typed `any` or `unknown` stay required, tuples stay tuples, a handler typed to return only `object` is left unchecked, `toJSON(key)` methods are applied, and `undefined` items in an array count as `null`. With a status that may be one of several, as in `reply(found ? 200 : 404, ...)`, each body need only fit one of them. With `validateResponses: 'throw'`, a mismatch in what an exception handler returns is now logged and reported in `onResponse`'s `info.error`.
