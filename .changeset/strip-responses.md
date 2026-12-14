---
'@kiotajs/core': minor
---

`checks.responses: 'strip'`: the cheap leak guard for production. It drops the fields a response's schema doesn't list, trimming by the schema's JSON Schema (built once per schema), without checking anything else, so it costs one walk over the body. A schema without JSON Schema is checked as with `'warn'` instead, and the log says so once. `'warn'` and `'throw'` also got cheaper: the body's JSON form is now built in one walk, not by `JSON.stringify` and `JSON.parse`.
