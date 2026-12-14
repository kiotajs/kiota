---
'@kiotajs/core': minor
---

**Breaking:** with `checks.responses` set to `'warn'` or `'throw'`, a body that passes its schema is sent as the schema returns it, as Fastify does with response schemas. A `z.object` drops the fields it doesn't list, so internal fields can't leak; `z.looseObject` keeps them. Interceptors see the schema's output too, and a `Date` goes out as the ISO string the schema checked. In production, `'strip'` drops the unlisted fields without checking the rest.
