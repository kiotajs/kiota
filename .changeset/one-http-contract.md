---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/testing': minor
'@kiotajs/openapi': patch
---

**An application behaves the same on every engine.** The core now matches routes, reads request bodies, answers `404`, `405` and `OPTIONS`, and encodes responses, which each engine did its own way before. An engine only moves requests and responses.

New:

- `NodeEngine`, from `@kiotajs/core/node`, serves an application with the HTTP server of Node.js alone: `new Application(new NodeEngine())`.
- The `bodyLimit` option of `Application`, and of a route, sets the largest request body it reads: `{ bodyLimit: '10mb' }`. It is 1 MiB by default.
- `TestEngine` answers as a server does: `405` and `OPTIONS`, body limits, content types, and bodies as a client reads them.

Changed for an app on Express:

- `new ExpressEngine({ bodyLimit })` is gone: use the application's `bodyLimit`. The default was 100 KB.
- An `OPTIONS` request that nothing else answers gets a `204`, where Express sent a `200` with the methods as its body. Its `Allow` header stays.
- A JSON body that is compressed (it has a `content-encoding`), or in a charset other than UTF-8, is a `415`. One with a `__proto__` or `constructor.prototype` key is a `400`. To accept them, parse the body with `middleware(express.json())`.
- Responses have no `ETag`, and a conditional `GET` is no longer answered with a `304`. Express settings such as `json spaces`, `json replacer`, `etag` and `case sensitive routing` don't apply to what the application answers.
- The first route added that matches a request answers it, whatever Express's routing settings say.
- A status that isn't one of a response, such as `reply(999)`, throws, and so does an `HttpError` whose status isn't from 400 to 599.

Changed for tests on `TestEngine`: a response's `headers` include the `content-type`, by lower-case name, and `body` is what a client reads: the value of JSON (a `Date` is a string), a string for text, and otherwise a `Uint8Array`. A request has a `url` in place of `path`, `params` and `query`, and `engine.routes` is gone (use `app.routes()`).

Changed for engine authors: `HttpEngine` is now `requestKey`, `responseKey`, `start(app, options)` and `stop(options)`, and an engine gives `app.handle` an `HttpExchange` for each request. `EngineExchange`, `EngineRoute`, `EngineStartOptions`, `matchPath` and `isJsonType` are gone, the helpers for a `node:http` server are in `@kiotajs/core/node`, and `engineChecks` is in `@kiotajs/testing/engine`, with more checks. The app calls `stop` after a start that failed too. See [Writing an engine](https://github.com/kiotajs/kiota/blob/main/docs/engines.md).
