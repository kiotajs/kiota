---
'@kiotajs/core': minor
---

`strictReturns`: a type-only switch, turned on once with `declare module '@kiotajs/core' { interface Register { strictReturns: true } }`, that makes the compile-time check of handler returns also fail a body with a field its schema doesn't list, at any depth. The error's `extra` names the field, such as `'items.qty'`. `Register` and `ExtraFields<Json, Input>` are exported.
