# Fastify engine

> **Package:** `@kiotajs/fastify`, with `fastify` 5 as a peer dependency

```sh
npm install @kiotajs/core @kiotajs/fastify fastify
```

`new FastifyEngine(options?)`, from `@kiotajs/fastify`, serves the application with Fastify 5 (install `fastify` 5.12 or
later next to it: it is a peer dependency). It makes the Fastify instance itself, as `engine.fastify`: register plugins,
hooks and content type parsers there, before the application starts or in an `onStart` hook. The application's routes
are added on `start`, after them.

An application moves between the engines without a change to its routes: paths, bodies, responses and errors behave the
same on each. What differs is what this page describes, and the plugins you add.

## Options

`new FastifyEngine(options)` takes [Fastify's server options](https://fastify.dev/docs/latest/Reference/Server/), such
as:

| Option             | Type                             | Default             | Description                                                               |
| ------------------ | -------------------------------- | ------------------- | ------------------------------------------------------------------------- |
| `bodyLimit`        | `number`                         | `1_048_576` (1 MiB) | The largest [request body](#request-bodies) the engine reads, in bytes.   |
| `https`            | `ServerOptions` of `node:https`  | HTTP                | Serve [HTTPS](#the-http-server), with this `key` and `cert`.              |
| `keepAliveTimeout` | `number`                         | `72_000`            | Milliseconds an idle connection stays open.                               |
| `trustProxy`       | `boolean`, addresses or a number | `false`             | Read the client's address from `X-Forwarded-*` headers, for `request.ip`. |
| `logger`           | Pino options, or `true`          | `false`             | Fastify's own log of each request, beside the app's [log](logging.md).    |

It refuses the few that would change what kiota promises on every engine: `caseSensitive` and `ignoreTrailingSlash`
(paths ignore case and a trailing slash), `frameworkErrors` (the application answers those errors) and `http2`.

`FastifyRequestKey` and `FastifyReplyKey` are the tokens for the current request and reply, `FastifyModule` is
`Module<FastifyEngine>`, a module whose `app.engine` is the `FastifyEngine` (so `app.engine.fastify.register(...)` adds a
plugin), and `FastifyRoutes<Prefix>` is `Routes<Prefix, FastifyEngine>`, for a function that adds a group's routes (see
[Split routes across files](routing.md#split-routes-across-files)). In a handler, `call.request` is Fastify's request
and `call.response` its reply.

## Plugins and hooks

A plugin registered on `engine.fastify` applies to the application's routes and to its `404`s, as it would to Fastify's
own. This one answers CORS preflight requests, with [`@fastify/cors`](https://github.com/fastify/fastify-cors):

```ts
import cors from '@fastify/cors';
import { Application } from '@kiotajs/core';
import { FastifyEngine, type FastifyModule } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

const crossOrigin: FastifyModule = (app) => {
  app.engine.fastify.register(cors, { origin: 'https://shop.example.com' });
};
const app = new Application(new FastifyEngine())
  .install(crossOrigin)
  .get('/products', () => [{ id: 1 }]);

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

### Options for one route

A plugin that has options for one route reads them from the route's `config`. Give it under the route's `engine`
option, typed as the plugin types it:

```ts
import rateLimit from '@fastify/rate-limit';
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

const engine = new FastifyEngine();
engine.fastify.register(rateLimit, { global: false });

const app = new Application(engine)
  .get('/', () => 'home')
  .post('/login', () => 'welcome', {
    engine: { config: { rateLimit: { max: 1, timeWindow: '1 minute' } } },
  });

const client = await testClient(app);
try {
  console.log((await client.post('/login')).status); // 200
  console.log((await client.post('/login')).status); // 429
  console.log((await client.get('/')).status); // 200
} finally {
  await client.close();
}
```

Hooks find it as `request.routeOptions.config`. It is always that of the route that answers the request, also when
another route matches the same path.

A hook made for one route or a group works as an [interceptor](interceptors.md) too, which is a call away:

```ts
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  Application,
  HttpError,
  type InterceptorFunction,
} from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient } from '@kiotajs/testing';

type Hook = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** Runs a Fastify hook, then the route unless the hook answered. */
const hook =
  (run: Hook): InterceptorFunction<FastifyEngine> =>
  async (call, next) => {
    await run(call.request, call.response);
    return call.response.sent ? undefined : next.handle(call);
  };

const members = hook((request) =>
  request.headers.authorization === 'Bearer secret'
    ? Promise.resolve()
    : Promise.reject(new HttpError(401)),
);

const app = new Application(new FastifyEngine())
  .get('/', () => 'home')
  .group('/members', (group) => {
    group.intercept(members);
    group.get('/news', () => 'news');
  });

const client = await testClient(app);
try {
  console.log((await client.get('/')).status); // 200
  console.log((await client.get('/members/news')).status); // 401
} finally {
  await client.close();
}
```

The hooks that plugins make work the same way, such as `(request) => request.jwtVerify()` with `@fastify/jwt`.

### Routes of your own

Routes you add to `engine.fastify` are Fastify's: no interceptor or scope covers them, and Fastify answers them and
their errors its own way. Fastify runs the most specific route for a request, whoever added it, so your `/users/me`
wins over the application's `/users/:id`. Two routes for one method and path fail `start`. A not-found handler for the
whole instance fails it too, since the application answers those requests; a plugin with a `prefix` can have its own.

## Responses

Fastify sends what a handler returns as follows: strings as `text/plain` unless the handler set a type (so a string that
echoes input is never served as HTML), bytes (a `Buffer`, a `Uint8Array` or another typed array, or an `ArrayBuffer`) as
they are, as `application/octet-stream` unless the handler set a type, and anything else as JSON, keeping any status or
headers the handler set. A readable stream (Node.js or web) or a `Blob` is sent as its bytes, a `Blob` with its own type
and length. The headers go out with the stream's first chunk, so one that fails before it, such as a file that isn't
there, is answered as an error; one that fails later cuts the connection.

A handler can respond through the reply too: with `reply.send(...)`, a plugin's method such as `reply.sendFile(...)`, or
`reply.hijack()` and `reply.raw`. When it does so after it returns, it returns `respondsItself` (see [Respond
yourself](responses.md#respond-yourself)).

## Request bodies

The engine parses a JSON body (up to `bodyLimit`, 1 MiB by default) when the app first asks for it, through a route's
`body` schema or `call.readBody`. So interceptors run first, and one that answers `401` spares the parsing. A malformed
body is an `HttpError` `400`, one too large a `413` and one of another type a `415`, which your exception handlers and
response hooks see. JSON is `application/json`, `text/json` and any type that ends in `+json`, in UTF-8 or the UTF-16 its
`charset` names. As Fastify does, the
engine refuses a body with a `__proto__` or `constructor.prototype` key, unless `onProtoPoisoning` and
`onConstructorPoisoning` say otherwise.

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
  ({ input }) => `Thanks, ${input.body.name}`,
  { body: z.object({ name: z.string() }) },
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

`@fastify/formbody` and `@fastify/multipart` add such parsers. A body with a `content-encoding` is a `415`, unless a
`preParsing` hook decodes it, as `@fastify/compress` does.

`call.readRawBody()` gives the body's bytes, for a body of any type, read or not. It rejects when a parser or a
`preParsing` hook of yours took them; a parser that leaves a `Buffer` as the body keeps them.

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

## HEAD and OPTIONS

A `HEAD` request runs the `GET` route and sends no body. An `OPTIONS` request that no route or plugin answers is a `405`
with an `Allow` header that lists the path's methods. Add `app.route('OPTIONS', path, handler)` to answer it yourself.

## Errors

An error that is neither an `HttpError` nor mapped by an exception handler goes to Fastify's error handling: its
`onError` hooks, then the error handler you set with `engine.fastify.setErrorHandler`. Without one, the engine sends
Problem Details, as for an `HttpError`: with the error's own error status or `500`, and its message as the `detail` only
when it is marked `expose`, so a server error's message and stack never reach the client. String `headers` it carries,
such as `Retry-After`, are sent. A server error is logged.

What Fastify refuses before a route runs, such as a bad `%` escape in a path, and what its plugins refuse with a `4xx`
`statusCode`, goes through the app like a request no route matched: its interceptors, exception handlers and response
hooks see it as an `HttpError`. The `detail` is the error's message for Fastify's own errors, written for the client,
and for others only when they are marked `expose`.

An error after the response has begun can't be answered any more, so the engine cuts the connection and the client sees
the response is incomplete. That error, and one after the response is complete, such as a scoped service failing to
dispose, go to the app's [log](logging.md), with `log.error`.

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
