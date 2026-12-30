# Recipes

> **Packages:** `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/testing`

Short answers to common needs, built from what kiota already has: one database transaction across several services,
CORS and security headers, access logs, request ids, traces and metrics by route, a readiness check, file uploads, and
webhooks.

## One transaction across several services

A use case such as checkout often runs several services, say `CartService` and `OrderService`, that must all write
through one database transaction, and roll back together if any of them fails. Most database libraries hand you the
transaction in a callback (`db.transaction(async (tx) => ...)`). Rather than building the services by hand inside it,
start a [scope](di/resolution.md#scopes) for the transaction, where the transaction is a [scope
value](di/resolution.md#scope-values) under the key services ask for the database by. Every service resolved from that
scope then gets the transaction where it asked for the database.

Three things make it work:

- **The database has two keys.** `RootDatabase` is the database itself, a singleton. `Database`, the one services ask
  for, is a `scoped` service that returns it, and that a unit of work replaces with its transaction.
- **The services that should join the transaction are `scoped`**, not singletons. A singleton belongs to the container
  and never sees a scope value, so it would write outside the transaction, and a rollback wouldn't undo it. Forgetting
  `lifetime: 'scoped'` can't cause that here: a singleton can't depend on `Database`, since that is scoped, so `start`
  fails and names the service. Outside a unit of work, a scoped service resolved from the request's scope gets the
  database itself, at the cost of one construction per request.
- **The scope is a new one, from the container.** A request's scope can't start a scope of its own, so a small
  `UnitOfWork` service holds the container and starts one per transaction with `container.withScope`. The scope is
  disposed before the transaction ends, so scoped services close first, then the transaction commits, or rolls back if
  the work threw.

```ts
import {
  Application,
  Container,
  Token,
  service,
  type Call,
  type Handler,
  type Module,
  type Scope,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

// What the services need from the database, and what both the database and a
// transaction provide (as a Drizzle or Kysely transaction does).
interface Db {
  insert(table: string, row: string): void;
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
}
/** The database itself, never a transaction. */
const RootDatabase = new Token<Db>('RootDatabase');
/** What services write through: the unit of work's transaction, or the database outside one. */
const Database = new Token<Db>('Database');

// A stand-in database that logs what happens, so the example can show it.
class MemoryDb implements Db {
  readonly log: string[];
  readonly #name: string;
  constructor(log: string[] = [], name = 'db') {
    this.log = log;
    this.#name = name;
  }
  insert(table: string, row: string): void {
    this.log.push(`${this.#name}: insert ${row} into ${table}`);
  }
  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    this.log.push('begin');
    try {
      const result = await work(new MemoryDb(this.log, 'tx'));
      this.log.push('commit');
      return result;
    } catch (error) {
      this.log.push('rollback');
      throw error;
    }
  }
}

class CartService {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  close(cart: string): void {
    this.#db.insert('carts', `${cart} closed`);
  }
}

class OrderService {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }
  create(cart: string): string {
    if (cart === 'empty') throw new Error('Nothing to order');
    this.#db.insert('orders', `order for ${cart}`);
    return `order for ${cart}`;
  }
}

/** Runs `work` in one transaction, with services resolved from a scope that holds it. */
class UnitOfWork {
  readonly #container: Container;
  readonly #db: Db;
  constructor(container: Container, db: Db) {
    this.#container = container;
    this.#db = db;
  }

  run<T>(work: (scope: Scope) => T | Promise<T>): Promise<T> {
    return this.#db.transaction((tx) =>
      this.#container.withScope((scope) => work(scope.value(Database, tx))),
    );
  }
}

type WithCart = { params: { cart: string } };

class CheckoutHandler implements Handler<WithCart> {
  readonly #unitOfWork: UnitOfWork;
  constructor(unitOfWork: UnitOfWork) {
    this.#unitOfWork = unitOfWork;
  }

  handle({ params: { cart } }: Call<WithCart>): Promise<unknown> {
    return this.#unitOfWork.run((scope) => {
      scope.get(CartService).close(cart);
      return { order: scope.get(OrderService).create(cart) };
    });
  }
}

const checkout: Module = (app) => {
  app.container
    .value(RootDatabase, new MemoryDb())
    .factory(Database, [RootDatabase], (root) => root, { lifetime: 'scoped' })
    .class(CartService, [Database], { lifetime: 'scoped' })
    .class(OrderService, [Database], { lifetime: 'scoped' })
    // The container itself isn't a service, so this one takes a factory.
    .factory(
      UnitOfWork,
      [RootDatabase],
      (root) => new UnitOfWork(app.container, root),
    )
    .class(CheckoutHandler, [UnitOfWork]);
  app.post('/carts/:cart/checkout', service(CheckoutHandler));
};

const app = new Application(new ExpressEngine()).install(checkout);
const client = await testClient(app);
try {
  const { log } = app.container.get(RootDatabase) as MemoryDb;

  await client.post('/carts/7/checkout');
  console.log(log);
  // [ 'begin', 'tx: insert 7 closed into carts', 'tx: insert order for 7 into orders', 'commit' ]

  log.length = 0;
  console.log((await client.post('/carts/empty/checkout')).status); // 500
  console.log(log); // [ 'begin', 'tx: insert empty closed into carts', 'rollback' ]
} finally {
  await client.close();
}
```

Things to know:

- The unit of work's scope is not the request's scope. It sees the container's registrations and singletons, but not
  the request's scope values (such as `ExpressRequestKey`) or the scoped instances the request already built. Pass what the
  work needs from the request as arguments, as `CheckoutHandler` passes the cart, or add it to the scope with another
  `.value(...)`.
- A service that must stay outside the transaction, such as an audit log that should survive a rollback, asks for
  `RootDatabase`, and can be a singleton. So can one that opens transactions of its own, as `UnitOfWork` does.
- `start` builds singletons but not scoped services (see [building at startup](di/building.md#building-at-startup)). It
  checks that the keys `CartService` names are registered, but a `CartService` constructor that throws shows up on the
  first checkout, or in a test of the route.
- The other way is to keep the services singletons and pass the transaction to each method (`create(tx, cart)`). It
  needs no scope, but every method that writes takes the transaction as a parameter.

## CORS

Express middleware covers CORS. Add it to the engine's Express app, so that it runs before the routes and answers the
browser's preflight `OPTIONS` requests itself. With the [`cors`](https://www.npmjs.com/package/cors) package:

```ts
import cors from 'cors';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine();
engine.express.use(cors({ origin: ['https://shop.example.com'] }));
const app = new Application(engine).get('/products', () => [{ id: 1 }]);

const client = await testClient(app);
try {
  const response = await client.get('/products', {
    headers: { origin: 'https://shop.example.com' },
  });
  console.log(response.headers.get('access-control-allow-origin')); // https://shop.example.com
} finally {
  await client.close();
}
```

The middleware sets the headers on errors too: an `HttpError`'s Problem Details and the app's 404 are sent through the
same Express response. On Fastify, [`@fastify/cors`](fastify.md#plugins-and-hooks) does all of this, and `NodeEngine`
[takes the same package](#cors-on-the-node-engine) as Express.

### Origins from configuration

The allowed origins usually differ per environment, so they belong in [configuration](configuration.md). The
configuration is only read as the app starts, so add the middleware in an `onStart` hook: it runs once the configuration
is read, and `ExpressEngine` adds the routes to Express only as it starts listening, after the start hooks, so the
middleware still runs before them. A module that takes the Express app keeps the setting and its middleware together:

```ts
import cors from 'cors';
import { z } from 'zod';
import type { Express } from 'express';
import { Application, ConfigKey, type Module } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const CorsSettings = new ConfigKey(
  'CorsSettings',
  z.object({
    CORS_ORIGINS: z.string().transform((list) => list.split(',')),
  }),
);

const corsFromConfig =
  (express: Express): Module =>
  (app) => {
    app.config(CorsSettings).onStart(() => {
      const { CORS_ORIGINS } = app.container.get(CorsSettings);
      express.use(cors({ origin: CORS_ORIGINS }));
    });
  };

const engine = new ExpressEngine();
const app = new Application(engine, {
  config: {
    CORS_ORIGINS: 'https://shop.example.com,https://admin.example.com',
  },
})
  .install(corsFromConfig(engine.express))
  .get('/products', () => [{ id: 1 }]);

const client = await testClient(app);
try {
  const response = await client.get('/products', {
    headers: { origin: 'https://admin.example.com' },
  });
  console.log(response.headers.get('access-control-allow-origin')); // https://admin.example.com
} finally {
  await client.close();
}
```

### CORS on the Node engine

`NodeEngine` has no middleware, but `cors` works without Express too, on the request and the response of Node.js. Run it
in front of the application, in the [server you make](application.md#the-http-server) for the engine:

```ts
import { createServer } from 'node:http';
import cors from 'cors';
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { testClient } from '@kiotajs/testing';

const allow = cors({ origin: ['https://shop.example.com'] });
const engine = new NodeEngine({
  createServer: (listener) =>
    createServer((request, response) => {
      allow(request, response, () => listener(request, response));
    }),
});
const app = new Application(engine).post('/orders', () => ({ id: 1 }));

const client = await testClient(app);
try {
  const preflight = await client.request('/orders', {
    method: 'OPTIONS',
    headers: {
      origin: 'https://shop.example.com',
      'access-control-request-method': 'POST',
    },
  });
  console.log(preflight.status); // 204
  console.log(preflight.headers.get('access-control-allow-origin')); // https://shop.example.com
} finally {
  await client.close();
}
```

The engine calls `createServer` as the application starts, once the configuration is read. So for [origins from
configuration](#origins-from-configuration), make the middleware inside it, from `app.container.get(CorsSettings)`.

## Security headers

The same goes for security headers. [`helmet`](https://www.npmjs.com/package/helmet) (`@fastify/helmet` on Fastify) sets
a sensible set of them and removes `X-Powered-By`. The engine's default Express app doesn't send `X-Powered-By` anyway;
an app you pass to `new ExpressEngine({ express: app })` does until you call `app.disable('x-powered-by')`. On
`NodeEngine`, `helmet` runs in front of the application [as `cors` does](#cors-on-the-node-engine).

```ts
import helmet from 'helmet';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const engine = new ExpressEngine();
engine.express.use(helmet());
const app = new Application(engine).get('/', () => 'home');

const client = await testClient(app);
try {
  const response = await client.get('/');
  console.log(response.headers.get('x-content-type-options')); // nosniff
  console.log(response.headers.has('x-powered-by')); // false
} finally {
  await client.close();
}
```

## Access logs

An [interceptor](interceptors.md) doesn't see the status the client got, since errors are answered outside every
interceptor. A [response hook](responses.md#response-hooks) does: `app.onResponse` runs once each request is answered,
unmatched ones included, with the status, the error if something threw, and the duration. Write the line to `call.log`,
so it goes wherever the app's [logger](logging.md) goes, with the request's own fields:

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient, testLogger } from '@kiotajs/testing';

const log = testLogger();
const app = new Application(new ExpressEngine(), { log })
  .onResponse(({ method, path, route, log }, { status = 500, duration }) => {
    const fields = { route: route?.path, status, duration };
    if (status >= 500) log.warn(fields, `${method} ${path}`);
    else log.info(fields, `${method} ${path}`);
  })
  .get('/users/:id', ({ params }) => params)
  .get('/fail', () => {
    throw new HttpError(503);
  });

const client = await testClient(app);
try {
  await client.get('/users/7');
  await client.get('/fail');

  console.log(log.lines().slice(1)); // [ 'info: GET /users/7', 'warn: GET /fail' ]
  console.log(log.entries[1]?.fields); // { route: '/users/:id', status: 200, duration: 0.84 }
} finally {
  await client.close();
}
```

`status` is `undefined` for an error [nothing in the app answered](errors.md#errors-nothing-answers), which is logged
and answered with a `500` after the hooks. `info.error` holds what was thrown, for a line that names it. `call.path`
doesn't include the query string, so query parameters such as tokens don't end up in the log.

## Request ids

A request id ties a client's report, a proxy's log and the app's own lines to one request. An interceptor added first
can take it from the `x-request-id` header a proxy or the client sent, or make one, then send it back with
[`call.setHeader`](responses.md#headers-on-every-response), which reaches error responses too, and put it on every
line of the [request's logger](logging.md#a-logger-per-request) with `call.addLogFields`. Keep the incoming id only if
it looks like one, so a client can't write anything it likes into the logs. To hand it to services, make it a scope
value: declare its key with `app.declareScopeValue` so `start` knows the request's scope holds it.

```ts
import { randomUUID } from 'node:crypto';
import { Application, HttpError, Token, type Module } from '@kiotajs/core';
import { TestEngine, testLogger } from '@kiotajs/testing';

const RequestId = new Token<string>('RequestId');
const valid = /^[\w.:-]{1,128}$/;

const requestIds: Module = (app) => {
  app.declareScopeValue(RequestId).intercept((call, next) => {
    const given = call.headers.get('x-request-id');
    const id = given !== null && valid.test(given) ? given : randomUUID();
    call.scope.value(RequestId, id);
    call.setHeader('x-request-id', id);
    call.addLogFields({ requestId: id });
    return next.handle(call);
  });
};

const log = testLogger();
const engine = new TestEngine();
const app = new Application(engine, { log })
  .install(requestIds)
  .exception(Error, 500)
  .get('/', ({ scope }) => ({ id: scope.get(RequestId) }))
  .get('/fail', () => {
    throw new Error('database down');
  });
try {
  await app.start();
  const ok = await engine.get('/', { headers: { 'x-request-id': 'abc-1' } });
  console.log(ok.body, ok.headers); // { id: 'abc-1' } { 'x-request-id': 'abc-1', ... }

  const failed = await engine.get('/fail', {
    headers: { 'x-request-id': 'abc-2' },
  });
  console.log(failed.status, failed.headers['x-request-id']); // 500 abc-2
  console.log(log.entries.at(-1)?.fields); // { requestId: 'abc-2', err: Error: database down ... }
} finally {
  await app.stop();
}
```

Install it before other modules, so its interceptor runs outermost and every line after it has the id. The app's
interceptors also run around the 404 of an unmatched request, so that has an id too. Singletons log through `LoggerKey`, so
their lines don't have it: [pino can add it to those](logging.md#fields-on-the-lines-of-a-singleton).

## Traces and metrics by route

[OpenTelemetry](https://opentelemetry.io/docs/languages/js/) measures requests at the HTTP server, which doesn't know
the application's routes. So every request's span is called `GET` or `POST`, and the durations of all routes are counted
together. An interceptor can say [which route answers](interceptors.md#go-by-the-route), and then the span and the
metrics have it, as `http.route`, on every engine:

```ts no-run
import { context } from '@opentelemetry/api';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';
import { Application, type Module } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';

/** Tells OpenTelemetry which route answers each request. */
const routeNames: Module = (app) => {
  app.intercept((call, next) => {
    const http = getRPCMetadata(context.active());
    if (http?.type === RPCType.HTTP && call.route !== undefined) {
      http.route = call.route.path;
    }
    return next.handle(call);
  });
};

const app = new Application(new NodeEngine())
  .install(routeNames)
  .get('/users/:id', ({ params }) => params);
await app.start({ port: 3000 });
```

OpenTelemetry must load before the application, so it goes on the command line:

```sh
npm install @opentelemetry/api @opentelemetry/core @opentelemetry/instrumentation \
  @opentelemetry/auto-instrumentations-node

node --experimental-loader=@opentelemetry/instrumentation/hook.mjs \
  --import @opentelemetry/auto-instrumentations-node/register src/main.ts
```

The span of a request for `/users/7` is now called `GET /users/:id`. That of a request no route matched is still called
`GET`, so the paths that strangers try don't each get a name.

- **Keep `--experimental-loader`**, though Node.js warns about it. With it, OpenTelemetry sees [ES
  modules](https://github.com/open-telemetry/opentelemetry-js/blob/main/doc/esm-support.md), such as kiota's packages.
  Without it, an application on `NodeEngine` shows no requests at all.
- To try it without a collector, set `OTEL_TRACES_EXPORTER=console` and `OTEL_METRICS_EXPORTER=console`, which print
  what would be sent.
- To find a request's trace from its log lines, add the trace's id to them in the same interceptor:
  `call.addLogFields({ traceId: trace.getActiveSpan()?.spanContext().traceId })`, with `trace` from
  `@opentelemetry/api`.
- For another metrics library, the response hook of the [access log](#access-logs) has what a histogram takes: the
  method, the route's path, the status and the duration.

## Readiness check

A readiness endpoint that turns ready once the engine listens, and not ready as soon as the app begins to stop, is a
pair of [lifecycle hooks](lifecycle.md#lifecycle-hooks): `onReady` and `onStopping`. [Lifecycle](lifecycle.md) has the
complete recipe, with the wait that lets a load balancer stop sending traffic before the engine stops.

## File uploads

A browser sends files in a form, as `multipart/form-data`, and the application parses only JSON. So read the form's
[bytes](requests.md#the-raw-bytes) and give them to a parser, such as
[`@fastify/busboy`](https://github.com/fastify/busboy), which works without Fastify. This is the same on every engine, and
the route's [`bodyLimit`](requests.md#the-body-limit) says how large an upload may be:

```ts
import { once } from 'node:events';
import { Busboy } from '@fastify/busboy';
import { z } from 'zod';
import { Application, HttpError, reply, type Call } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { testClient } from '@kiotajs/testing';

/** The request's form: its fields as strings, and its files as `File`s. */
async function readForm(call: Call): Promise<FormData> {
  const contentType = call.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new HttpError(415, 'Expected a form, as multipart/form-data');
  }
  const bytes = await call.readRawBody();
  const form = new FormData();
  try {
    const parser = new Busboy({
      headers: { 'content-type': contentType },
      // `bodyLimit` bounds the sizes. Many tiny parts would be slow to read.
      limits: { parts: 100, fieldSize: Infinity },
    });
    parser
      .on('field', (name, value) => form.append(name, value))
      .on('file', (field, stream, name, _encoding, type) => {
        const chunks: Buffer[] = [];
        stream
          .on('data', (chunk: Buffer) => chunks.push(chunk))
          .on('end', () => form.append(field, new File(chunks, name, { type })))
          // The parser fails too, so this only has to listen: see below.
          .on('error', () => undefined);
      })
      // Thrown, so that the parser stops at once.
      .on('partsLimit', () => {
        throw new Error('Too many fields and files');
      });
    const finished = once(parser, 'finish');
    parser.end(bytes);
    await finished;
  } catch (cause) {
    throw new HttpError(400, 'The form could not be read', { cause });
  }
  return form;
}

const NewPhoto = z.object({
  title: z.string().min(1),
  photo: z.file().min(1).mime(['image/jpeg', 'image/png']),
});

const app = new Application(new NodeEngine()).post(
  '/photos',
  { bodyLimit: '5mb' },
  async (call) => {
    const form = Object.fromEntries(await readForm(call));
    const checked = NewPhoto.safeParse(form);
    if (!checked.success) {
      throw new HttpError(400, 'The form is invalid', {
        extensions: { errors: checked.error.issues },
      });
    }
    const { title, photo } = checked.data;
    // Store `photo.stream()` here, under a name of your own.
    return reply(201, { title, size: photo.size });
  },
);

const client = await testClient(app);
try {
  const form = new FormData();
  form.append('title', 'An egg');
  form.append('photo', new File(['...'], 'egg.png', { type: 'image/png' }));
  const created = await client.post('/photos', { body: form });
  console.log(created.status, await created.json()); // 201 { title: 'An egg', size: 3 }

  form.delete('photo');
  const refused = await client.post('/photos', { body: form });
  console.log(refused.status, await refused.json());
  // 400 { errors: [{ path: ['photo'], message: '...', ... }], detail: 'The form is invalid', ... }
} finally {
  await client.close();
}
```

Things to know:

- **Keep the listener for the file's `error`.** When a form ends in the middle of a file, that file's stream fails, and
  Node.js ends the process on an error that nobody listens to. One bad request would stop the server.
- The whole form is in memory while the request runs, which suits photos and documents. For larger files, such as
  videos, let the browser send them to your file storage itself, at a URL that the application signs for it.
- A file's name and type are only what the client says. Don't use the name as a path, or the type as proof of what the
  file holds.
- `Object.fromEntries` keeps one value for each name. For several files under one name, use `form.getAll('photos')`.
- A `body` schema checks JSON, so this route has none. For [OpenAPI](openapi.md#what-the-document-says), describe the form
  as the `requestBody` of the `openapi` entry in `docs.extensions`.
- Node.js can parse a form without a package, with `new Response(bytes, { headers }).formData()`, but advises servers
  not to.

## Webhooks

A payment gateway or a code host signs each webhook with a shared secret: an HMAC of the body's bytes, sent in a header.
Check it against `call.readRawBody()`, the bytes as they arrived, not the parsed body, which can differ in spacing or key
order. An interceptor on the webhook routes keeps the check in one place, and answers `401` when it fails.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  Application,
  HttpError,
  type InterceptorFunction,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const secret = 'whsec_test';
const sign = (bytes: Uint8Array) =>
  createHmac('sha256', secret).update(bytes).digest('hex');

const signed: InterceptorFunction = async (call, next) => {
  const expected = Buffer.from(sign(await call.readRawBody()));
  const given = Buffer.from(call.headers.get('x-signature') ?? '');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'Invalid signature');
  }
  return next.handle(call);
};

const app = new Application(new ExpressEngine()).group('/hooks', (hooks) => {
  hooks.intercept(signed);
  hooks.post(
    '/payments',
    { body: z.object({ type: z.string() }) },
    ({ input }) => ({ received: input.body.type }),
  );
});

const client = await testClient(app);
try {
  const body = '{"type": "charge.success"}';
  const response = await client.post('/hooks/payments', {
    body,
    headers: {
      'content-type': 'application/json',
      'x-signature': sign(new TextEncoder().encode(body)),
    },
  });
  console.log(await response.json()); // { received: 'charge.success' }

  const forged = await client.post('/hooks/payments', {
    body,
    headers: { 'content-type': 'application/json', 'x-signature': 'nope' },
  });
  console.log(forged.status); // 401
} finally {
  await client.close();
}
```

`call.readRawBody()` works for any content type, such as a gateway's form bodies. If your Express app parses them itself,
give the parser `verify: keepRawBody` (see [Request bodies](express.md#request-bodies)). Answer
`2xx` once the event is recorded, since most gateways send it again after any other answer.
