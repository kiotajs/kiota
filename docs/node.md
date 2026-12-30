# Node engine

> **Package:** `@kiotajs/core`, at `@kiotajs/core/node`, with no other dependency

`new NodeEngine(options?)`, from `@kiotajs/core/node`, serves the application with the HTTP server of Node.js and
nothing else. It suits an application that needs no Express middleware or Fastify plugins: it is the fastest engine, and
the core is all there is to install. [CORS](recipes.md#cors-on-the-node-engine), [security
headers](recipes.md#security-headers) and [file uploads](recipes.md#file-uploads) work on it too.

```ts
import { Application, inject } from '@kiotajs/core';
import { NodeEngine, NodeRequestKey } from '@kiotajs/core/node';

const app = new Application(new NodeEngine())
  .get('/hello/:name', ({ params }) => ({ hello: params.name }))
  .get(
    '/ip',
    inject([NodeRequestKey], (request) => request.socket.remoteAddress),
  );

const { url } = await app.start({ host: '127.0.0.1' });
try {
  console.log(await (await fetch(`${url}/hello/ada`)).json()); // { hello: 'ada' }
  console.log(await (await fetch(`${url}/ip`)).text()); // 127.0.0.1
} finally {
  await app.stop();
}
```

Each request's scope holds the server's own
[`IncomingMessage`](https://nodejs.org/api/http.html#class-httpincomingmessage) and
[`ServerResponse`](https://nodejs.org/api/http.html#class-httpserverresponse), under `NodeRequestKey` and
`NodeResponseKey`, as `/ip` shows.

`options.createServer` makes the server, such as for HTTPS, and `engine.server` is that server while it listens: see [The
HTTP server](application.md#the-http-server).
