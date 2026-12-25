---
'@kiotajs/fastify': minor
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

`@kiotajs/fastify` serves an application with Fastify 5: `new Application(new FastifyEngine())`. Routes, bodies, responses and errors behave as they do on Express, and `engine.fastify` takes Fastify's plugins and hooks. See [Fastify engine](https://github.com/kiotajs/kiota/blob/main/docs/fastify.md).

- `@kiotajs/core/engine` has the helpers that engines on a `node:http` server share, such as `ServerConnections` for `stop`, `requestHeaders`, `responseSignal` and `toHttpError`.
- `engineChecks` has two more checks: paths ignore case, and the first route added wins when several match.
