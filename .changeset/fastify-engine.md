---
'@kiotajs/fastify': minor
'@kiotajs/core': minor
'@kiotajs/testing': minor
---

`@kiotajs/fastify` serves an application with Fastify 5: `new Application(new FastifyEngine())`. Routes, bodies, responses and errors behave as they do on Express, and `engine.fastify` takes Fastify's plugins and hooks. See [Fastify engine](https://github.com/kiotajs/kiota/blob/main/docs/fastify.md).

- `@kiotajs/core/engine` has the helpers that engines on a `node:http` server share, such as `ServerConnections` for `stop`, `requestView`, `responseSignal` and `toHttpError`.
- A route's new `engine` option holds settings only the app's engine takes, such as `{ engine: { config: { rateLimit: { max: 5 } } } }` for Fastify's plugins. An engine names those it takes in `routeOptions`; any other is refused.
- The app calls the engine's `stop` after a start that failed too, so that it can release what `onStart` hooks set up on it.
- `engineChecks` has three more checks: paths ignore case, the first route added wins when several match, and `stop` works after a failed start.
