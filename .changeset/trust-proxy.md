---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/fastify': minor
'@kiotajs/testing': minor
---

**`call.client` says who sent a request, behind a proxy too**, the same on every engine: its `address`, `protocol` and `host`. Name your proxies in the new `trustProxy` option, and their `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` headers count; anybody else's never do.

```ts
const app = new Application(engine, { trustProxy: ['10.0.0.0/8'] });
app.get('/', ({ client }) => client.address);
```

In tests, `TestEngine`'s calls take a `connection`, and `testCall` a `client`.

Changed for engine authors: an `HttpExchange` has a `connection`, `{ address, secure }`. `requestConnection` (@kiotajs/core/node) makes it for a `node:http` request.
