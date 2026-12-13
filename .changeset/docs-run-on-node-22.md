---
'@kiotajs/core': patch
---

Every example in the docs now runs on Node.js 22. They disposed with `await using`, which Node.js 22 can't parse (it
arrived in Node.js 24), so the unit-of-work recipe and the others crashed there; they now dispose in a `finally`. CI
runs the examples on plain Node.js 22.13, 24 and 26, without Vitest's compilation. The docs also gain a section on
dates in API schemas (`z.iso.datetime()` in schemas, `Date` in services) and list `@kiotajs/openapi` in Getting started.
