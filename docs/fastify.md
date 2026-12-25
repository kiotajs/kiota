# Fastify engine

> **Package:** `@kiotajs/fastify`, with `fastify` 5 as a peer dependency

```sh
npm install @kiotajs/core @kiotajs/fastify fastify
```

`new FastifyEngine(options?)`, from `@kiotajs/fastify`, serves the application with Fastify 5 (install `fastify` 5.12 or
later next to it: it is a peer dependency). It makes the Fastify instance itself, as `engine.fastify`: register plugins,
hooks and content type parsers there, before the application starts or in an `onStart` hook. The application's routes
are added on `start`, after them.

An application moves between the engines without a change to its routes: paths, [bodies](requests.md#reading-the-body),
[responses](responses.md#return-a-value) and [errors](errors.md) behave the same on each. What differs is what this page
describes, and the plugins you add.

## Options

`new FastifyEngine(options)` takes [Fastify's server options](https://fastify.dev/docs/latest/Reference/Server/), such
as:

| Option             | Type                             | Default  | Description                                                               |
| ------------------ | -------------------------------- | -------- | ------------------------------------------------------------------------- |
| `https`            | `ServerOptions` of `node:https`  | HTTP     | Serve [HTTPS](#the-http-server), with this `key` and `cert`.              |
| `keepAliveTimeout` | `number`                         | `72_000` | Milliseconds an idle connection stays open.                               |
| `trustProxy`       | `boolean`, addresses or a number | `false`  | Read the client's address from `X-Forwarded-*` headers, for `request.ip`. |
| `logger`           | Pino options, or `true`          | `false`  | Fastify's own log of each request, beside the app's [log](logging.md).    |

It refuses `bodyLimit`, for which the application has its [own option](requests.md#the-body-limit), `frameworkErrors`,
since the application answers those errors, and `http2`. `routerOptions` are for the routes you add to `engine.fastify`:
the application matches its own.

Each request's scope holds Fastify's own request and reply, under `FastifyRequestKey` and `FastifyReplyKey`. Take them
with [`inject`](handlers.md#functions-with-inject), or with `call.scope.get(...)`:

```ts
import { Application, inject } from '@kiotajs/core';
import { FastifyEngine, FastifyRequestKey } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

const app = new Application(new FastifyEngine()).get(
  '/ip',
  inject([FastifyRequestKey], (request) => request.ip),
);

const client = await testClient(app);
try {
  console.log(await (await client.get('/ip')).text()); // 127.0.0.1
} finally {
  await client.close();
}
```

## Plugins and hooks

A plugin registered on `engine.fastify` applies to the application's routes and to its `404`s, as it would to Fastify's
own. This one answers CORS preflight requests, with [`@fastify/cors`](https://github.com/fastify/fastify-cors):

```ts
import cors from '@fastify/cors';
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

const engine = new FastifyEngine();
engine.fastify.register(cors, { origin: 'https://shop.example.com' });
const app = new Application(engine).get('/products', () => [{ id: 1 }]);

const client = await testClient(app);
try {
  const response = await client.request('/products', {
    method: 'OPTIONS',
    headers: {
      origin: 'https://shop.example.com',
      'access-control-request-method': 'GET',
    },
  });
  console.log(response.status); // 204
  console.log(response.headers.get('access-control-allow-origin')); // https://shop.example.com
} finally {
  await client.close();
}
```

Options that come from [configuration](configuration.md) are known once the app starts, so register such a plugin in an
`onStart` hook, as [the CORS recipe](recipes.md#origins-from-configuration) does for Express.

Fastify's hooks run around the application:

1. `onRequest`, `preParsing`, `preValidation` and `preHandler` hooks run first. An `HttpError` one throws, or another
   error with a `4xx` `statusCode`, goes through the application like a request no route matched, so its exception
   handlers and response hooks see it, and it is sent as Problem Details.
2. The application's interceptors and the handler run. No route has a Fastify schema: a kiota route's own schemas check
   its input and its responses.
3. `onSend` hooks get the body as it goes out: text, a `Buffer` or a stream. `preSerialization` hooks don't run, since
   the JSON is written by then.

### Hooks for one route or group

A plugin's options for one route, such as `config`, have no place on a kiota route. A hook made for one route or a
group works as an [interceptor](interceptors.md) instead, which is a call away. That includes the hooks plugins make,
such as `fastify.rateLimit` of `@fastify/rate-limit`:

```ts
import rateLimit from '@fastify/rate-limit';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  Application,
  HttpError,
  inject,
  type InterceptorFunction,
} from '@kiotajs/core';
import {
  FastifyEngine,
  FastifyReplyKey,
  FastifyRequestKey,
} from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

type Hook = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** Runs a Fastify hook, then the route unless the hook answered. */
const hook = (run: Hook): InterceptorFunction =>
  inject(
    [FastifyRequestKey, FastifyReplyKey],
    async (request, reply, call, next) => {
      await run(request, reply);
      return reply.sent ? undefined : next.handle(call);
    },
  );

const engine = new FastifyEngine();
// Awaited, so that Fastify has loaded the plugin, and `rateLimit` is there.
await engine.fastify.register(rateLimit, { global: false });
const limit = engine.fastify.rateLimit({ max: 1, timeWindow: '1 minute' });
const limited = hook((request, reply) =>
  limit.call(engine.fastify, request, reply),
);

const members = hook((request) =>
  request.headers.authorization === 'Bearer secret'
    ? Promise.resolve()
    : Promise.reject(new HttpError(401)),
);

const app = new Application(engine)
  .post('/login', { interceptors: [limited] }, () => 'welcome')
  .group('/members', (group) => {
    group.intercept(members);
    group.get('/news', () => 'news');
  });

const client = await testClient(app);
try {
  console.log((await client.post('/login')).status); // 200
  console.log((await client.post('/login')).status); // 429
  console.log((await client.get('/members/news')).status); // 401
} finally {
  await client.close();
}
```

A hook on `engine.fastify` itself runs for every route. One route of Fastify's, `/*`, stands for all of the application's,
so `request.routeOptions` says nothing of the one that answers.

### Routes of your own

Routes you add to `engine.fastify` are Fastify's: no interceptor or scope covers them, and Fastify answers them and
their errors its own way. They answer before the application's: your `/users/:id` wins over the application's
`/users/me`. Only a route of yours for every path, `/*`, comes after them. A not-found handler for the whole instance
fails `start`, since the application answers those requests; a plugin with a `prefix` can have its own.

## Responses

What a handler returns goes out through `reply.send`, so through your `onSend` hooks, such as those of
`@fastify/compress`.

A handler can respond through the reply too: with `reply.send(...)`, a plugin's method such as `reply.sendFile(...)`, or
`reply.hijack()` and `reply.raw`. When it does so after it returns, it returns `respondsItself` (see [Respond
yourself](responses.md#respond-yourself)).

## Request bodies

The application [reads the body itself](requests.md#reading-the-body), so Fastify's own parsers don't run, and
`request.body` stays `undefined`, except where a content type parser of yours sets it: Fastify runs that one before the
application, and `call.readBody` checks what it gives. That is how to read other types, such as forms:

```ts
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';
import { z } from 'zod';

const engine = new FastifyEngine();
engine.fastify.addContentTypeParser(
  'application/x-www-form-urlencoded',
  { parseAs: 'string' },
  (_request, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(String(body))));
  },
);
const app = new Application(engine).post(
  '/contact',
  { body: z.object({ name: z.string() }) },
  ({ input }) => `Thanks, ${input.body.name}`,
);

const client = await testClient(app);
try {
  const response = await client.post('/contact', {
    body: 'name=Ada',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  console.log(await response.text()); // Thanks, Ada
} finally {
  await client.close();
}
```

`@fastify/formbody` and `@fastify/multipart` add such parsers. They have limits of their own, which the application's
`bodyLimit` doesn't change. A body with a `content-encoding` is a `415`, unless a `preParsing` hook decodes it, as
`@fastify/compress` does.

[`call.readRawBody()`](requests.md#the-raw-bytes) rejects when a parser or a `preParsing` hook of yours took the body's
bytes; a parser that leaves a `Buffer` as the body keeps them.

## The HTTP server

`engine.fastify.server` is the Node.js server, there from the beginning. For HTTPS, pass `https`:

```ts no-run
import { readFileSync } from 'node:fs';
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';

const engine = new FastifyEngine({
  https: { key: readFileSync('key.pem'), cert: readFileSync('cert.pem') },
});
await new Application(engine).start({ port: 443 });
```

Behind a load balancer, `keepAliveTimeout` should be longer than the balancer's own idle timeout, or it may send a
request on a connection Node.js is closing.

For WebSockets, register [`@fastify/websocket`](https://github.com/fastify/fastify-websocket) and add its routes to
`engine.fastify`, inside a plugin so that they come after it. They are [routes of your own](#routes-of-your-own). The
plugin closes its connections as the app stops. `stop` waits for connections another library upgraded until its timeout,
then closes them, so close them in an `onStopping` hook to stop at once.

`stop` runs Fastify's `onClose` hooks, so plugins close what they opened, before the container is disposed. A start that
fails runs them too. Call `app.stop()`, not `fastify.close()`.

## Errors

An error that is neither an `HttpError` nor mapped by an exception handler goes to Fastify's error handling: its
`onError` hooks, then the error handler you set with `engine.fastify.setErrorHandler`. Without one, the application
answers it with a `500`: see [Errors nothing answers](errors.md#errors-nothing-answers).

What Fastify refuses before a route runs, and an error of its plugins, goes through the application like a request no
route matched: its interceptors, exception handlers and response hooks see it, as an `HttpError` when it is the client's
(one with a `4xx` `statusCode`). Its message is the `detail` only when it is marked `expose`, and string `headers` it
carries, such as `Retry-After`, are sent.

```ts
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

const engine = new FastifyEngine();
engine.fastify.setErrorHandler((_error, _request, reply) =>
  reply.code(500).send({ error: 'Something went wrong' }),
);
const app = new Application(engine).get('/fail', () => {
  throw new Error('disk full');
});

const client = await testClient(app);
try {
  console.log(await (await client.get('/fail')).json()); // { error: 'Something went wrong' }
} finally {
  await client.close();
}
```
