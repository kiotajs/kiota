# Recipes

> **Packages:** `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/testing`

Short answers to common needs, built from what kiota already has: one database transaction across several services,
CORS and security headers, access logs, request ids, a readiness check, and webhooks.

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
same Express response. On Fastify, [`@fastify/cors`](fastify.md#plugins-and-hooks) does all of this.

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

## Security headers

The same goes for security headers. [`helmet`](https://www.npmjs.com/package/helmet) (`@fastify/helmet` on Fastify) sets
a sensible set of them and removes `X-Powered-By`. The engine's default Express app doesn't send `X-Powered-By` anyway;
an app you pass to `new ExpressEngine({ express: app })` does until you call `app.disable('x-powered-by')`.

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

## Readiness check

A readiness endpoint that turns ready once the engine listens, and not ready as soon as the app begins to stop, is a
pair of [lifecycle hooks](lifecycle.md#lifecycle-hooks): `onReady` and `onStopping`. [Lifecycle](lifecycle.md) has the
complete recipe, with the wait that lets a load balancer stop sending traffic before the engine stops.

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
