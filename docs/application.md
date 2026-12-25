# Creating a server

> **Packages:** `@kiotajs/core`, and an engine such as `@kiotajs/express`

`Application` turns the [DI container](di/README.md) into an HTTP server: it owns a container, gives each request its
own scope, runs your routes through interceptors, and closes everything again on shutdown. It doesn't serve HTTP
itself. An engine does that: `ExpressEngine` serves an application with Express 5, `FastifyEngine` with Fastify 5,
`NodeEngine` with the server of Node.js alone, and any server can take their place by implementing `HttpEngine` (see
[Writing an engine](engines.md)).

The core has no dependencies and imports no framework, so an app on another engine doesn't install Express.
`packages/core/test/entry-points.test.ts` keeps it that way.

## Create and start an application

Create an `Application` with the engine that serves it, add routes (here through a [module](modules.md)), and start it:

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine, type ExpressModule } from '@kiotajs/express';

class Greeter {
  greet(name: string): string {
    return `Hello, ${name}!`;
  }
}

// A module: the services and routes of one feature.
const greetings: ExpressModule = (app) => {
  app.container.class(Greeter);
  app.get('/hello/:name', ({ params, scope }) =>
    scope.get(Greeter).greet(params.name),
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

## Configure the application

`new Application(engine, options?)` takes these options:

| Option               | Type                | Default           | Description                                                                                                                                                                                                   |
| -------------------- | ------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `container`          | `Container`         | a new container   | The container to use. The application disposes it on stop.                                                                                                                                                    |
| `stopTimeout`        | `number`            | `10_000`          | Milliseconds `stop` waits for requests in flight before closing their connections; `Infinity` for no limit.                                                                                                   |
| `bodyLimit`          | `number \| string`  | `'1mb'`           | The largest [request body](requests.md#the-body-limit) the application reads; a route's own `bodyLimit` replaces it.                                                                                          |
| `config`             | `ConfigSources`     | `process.env`     | Where `app.config` reads configuration from: one source, or a list merged in order.                                                                                                                           |
| `log`                | `Logger`            | `consoleLogger()` | Where the app reports; `app.log`, and `Log` in the container.                                                                                                                                                 |
| `buildScoped`        | `boolean`           | `false`           | Also build each scoped service once on start (see [Build scoped services at start](lifecycle.md#build-scoped-services-at-start)).                                                                             |
| `onResponseMismatch` | `'throw' \| 'warn'` | `'throw'`         | What a response that doesn't match its schema does: fail the request, or log a warning and go out as it is (see [Check responses against their schemas](responses.md#check-responses-against-their-schemas)). |

Settings of your own, such as a database URL, come from [Configuration](configuration.md).

## Choose an engine

| Engine          | Package              | Serves the app with                                                                        |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------ |
| `ExpressEngine` | `@kiotajs/express`   | Express 5, over real HTTP. See [Express engine](express.md).                               |
| `FastifyEngine` | `@kiotajs/fastify`   | Fastify 5, over real HTTP. See [Fastify engine](fastify.md).                               |
| `NodeEngine`    | `@kiotajs/core/node` | The HTTP server of Node.js, and nothing else. See [Node engine](node.md).                  |
| `TestEngine`    | `@kiotajs/testing`   | Nothing: requests are calls in memory. See [Testing](testing.md#testing-without-a-server). |

Code written against `Call`, `Module` and the other core types with no engine named runs on any engine. Code that
needs the engine's own request or response names the engine, such as `Call<ExpressEngine>` or `ExpressModule`, and
`call.request` and `call.response` are then typed as Express's.

Choose Express for its middleware and the code you already have, and Fastify for its plugins, such as
[`@fastify/websocket`](https://github.com/fastify/fastify-websocket) or
[`@fastify/multipart`](https://github.com/fastify/fastify-multipart). `NodeEngine` suits an application that needs
neither. An application behaves the same on each, so you can change your mind.

## What's next

- [Routing](routing.md): add routes and groups.
- [Modules and plugins](modules.md): split the application into features.
- [Application structure](application-structure.md): a whole feature, end to end.
