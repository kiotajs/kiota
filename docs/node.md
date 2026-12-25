# Node engine

> **Package:** `@kiotajs/core`, at `@kiotajs/core/node`, with no other dependency

`new NodeEngine(options?)`, from `@kiotajs/core/node`, serves the application with the HTTP server of Node.js and
nothing else. It suits an application that needs no Express middleware or Fastify plugins: it is the fastest engine, and
the core is all there is to install. A handler's `call.request` and `call.response` are the server's own
[`IncomingMessage`](https://nodejs.org/api/http.html#class-httpincomingmessage) and
[`ServerResponse`](https://nodejs.org/api/http.html#class-httpserverresponse).

```ts
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';

const app = new Application(new NodeEngine()).get(
  '/hello/:name',
  ({ params }) => ({ hello: params.name }),
);

const { url } = await app.start({ host: '127.0.0.1' });
try {
  console.log(await (await fetch(`${url}/hello/ada`)).json()); // { hello: 'ada' }
} finally {
  await app.stop();
}
```

An application behaves the same on this engine as on the [Express](express.md) and [Fastify](fastify.md) ones, so you can
begin here and change the engine when you need a framework's middleware.

## The HTTP server

`engine.server` is the Node.js server, from when it listens (so in [`onReady`](lifecycle.md#lifecycle-hooks) hooks) until
the engine stops. Set its timeouts there: behind a load balancer, `keepAliveTimeout` should be longer than the
balancer's own idle timeout, or it may send a request on a connection Node.js is closing.

To make the server yourself, such as for HTTPS, pass `createServer`. The engine calls it once as it starts, with the
listener for the app's requests, and listens on what it returns:

```ts no-run
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';

const engine = new NodeEngine({
  createServer: (listener) =>
    createServer(
      { key: readFileSync('key.pem'), cert: readFileSync('cert.pem') },
      listener,
    ),
});
await new Application(engine).start({ port: 443 });
```

A WebSocket library attaches to `engine.server` in an `onReady` hook, or handles its `upgrade` events. Those connections
are the library's: no interceptor or route sees them. `stop` waits for them until its timeout, then closes them, so
close them in an `onStopping` hook to stop at once.

## Errors

An error that is neither an `HttpError` nor mapped by an [exception handler](errors.md#exception-handlers) is answered
with a `500`, or its own `5xx` status, that says nothing of it, and logged to the app's [log](logging.md). See [Errors
nothing answers](errors.md#errors-nothing-answers).

`NodeRequestKey` and `NodeResponseKey` are the keys of the current request and response, for scoped services that need
them.
