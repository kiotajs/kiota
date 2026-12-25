# Creating a server

> **Packages:** `@kiotajs/core`, and an engine such as `@kiotajs/express`

An `Application` holds your routes and services. An engine serves it. This page creates one, chooses its engine, and sets
up the HTTP server under it.

## Create and start an application

Create an `Application` with the engine that serves it, add routes (here through a [module](modules.md)), and start it:

```ts
import { Application, inject, type Module } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

class Greeter {
  greet(name: string): string {
    return `Hello, ${name}!`;
  }
}

// A module: the services and routes of one feature.
const greetings: Module = (app) => {
  app.container.class(Greeter);
  app.get(
    '/hello/:name',
    inject([Greeter], (greeter, { params }) => greeter.greet(params.name)),
  );
};

const app = new Application(new ExpressEngine()).install(greetings);

// Builds the container, adds the routes to Express and listens.
const { port } = await app.start();

const response = await fetch(`http://localhost:${String(port)}/hello/kiota`);
console.log(await response.text()); // Hello, kiota!

// Stops Express (letting requests in flight finish), then disposes the container.
await app.stop();
```

`start` resolves to the address the engine listens on. Pass `{ port, host }` to choose it: by default the port is `0`,
any free port, which suits tests. [Lifecycle](lifecycle.md) covers what `start` and `stop` do in full, and how to stop
gracefully.

`new Application(engine, options?)` takes [options](reference.md#new-applicationengine-options), such as its logger, where
it reads configuration from, and the largest body it accepts. Settings of your own, such as a database URL, come from
[Configuration](configuration.md).

## Choose an engine

| Engine                        | Package              | Serves the app with                                                                        |
| ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------ |
| [`NodeEngine`](node.md)       | `@kiotajs/core/node` | The HTTP server of Node.js, and nothing else.                                              |
| [`ExpressEngine`](express.md) | `@kiotajs/express`   | Express 5, for its middleware and the code you already have.                               |
| [`FastifyEngine`](fastify.md) | `@kiotajs/fastify`   | Fastify 5, for its plugins.                                                                |
| `TestEngine`                  | `@kiotajs/testing`   | Nothing: requests are calls in memory. See [Testing](testing.md#testing-without-a-server). |

An application moves between them without a change to its routes: paths, [bodies](requests.md#reading-the-body),
[responses](responses.md#return-a-value) and [errors](errors.md) are the application's own, and behave the same on each. So
begin with `NodeEngine`, and change the engine when you need a framework's middleware or plugins. The core's types name no
engine, and only code that takes [the engine's own objects](handlers.md#the-engines-own-objects) is tied to one.

To serve an application with anything else, see [Writing an engine](engines.md).

## The HTTP server

Every engine but `TestEngine` listens on a server of Node.js: `engine.server` on `NodeEngine` and `ExpressEngine`, from
when it listens until it stops, and `engine.fastify.server` on `FastifyEngine`.

**Behind a load balancer**, `keepAliveTimeout` should be longer than the balancer's own idle timeout, or the balancer may
send a request on a connection that Node.js is closing. Set it in an [`onReady`](lifecycle.md#lifecycle-hooks) hook, or
with Fastify's option of that name:

```ts
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';

const app = new Application(new NodeEngine());
app.onReady(() => {
  const { server } = app.engine;
  if (server !== undefined) server.keepAliveTimeout = 65_000;
});
await app.start();
console.log(app.engine.server?.keepAliveTimeout); // 65000
await app.stop();
```

**For HTTPS**, or any server you make yourself, pass `createServer` to `NodeEngine` or `ExpressEngine`. The engine calls it
once as it starts, with the listener for the app's requests, and listens on what it returns. `FastifyEngine` takes
Fastify's own `https` option, with the same `key` and `cert`.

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

**A WebSocket library** attaches to the server in an `onReady` hook, or handles its `upgrade` events. Those connections are
the library's: no interceptor or route sees them. `stop` waits for them until its timeout, then closes them, so close them
in an `onStopping` hook to stop at once. On Fastify, [`@fastify/websocket`](fastify.md#routes-of-your-own) does this for
you.
