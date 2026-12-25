# Handlers as services

> **Package:** `@kiotajs/core`

A route's handler can be a function, but a handler with dependencies is better as a service: a class registered in the
[container](di/README.md), built with what it needs, and resolved for each request. This page shows how, and how to
choose its lifetime.

## Three kinds of handler

A route takes one of three things as its handler, and which one is always plain from what you pass:

- a **function**, which is called with the call;
- a **`Handler` object**, anything with a `handle(call)` method, whose `handle` is called;
- **`service(key)`**, a `Handler` registered in the container under `key` (a class or a token).

`Handler` has one method, `handle(call)`, that takes the request and returns the response. The call's `params`,
`query`, `headers` and `readBody` read the request, next to the request's `scope`. So a handler takes the services it
needs in its constructor and reads the request from the call. Nothing in it belongs to one request, so one instance
serves them all: a `singleton`, the container's default lifetime.

```ts
import {
  Application,
  HttpError,
  service,
  type Call,
  type Handler,
  type Module,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

class UserRepository {
  readonly #users = new Map([['7', 'Ada']]);
  find(id: string): string | undefined {
    return this.#users.get(id);
  }
}

type WithId = { params: { id: string } };

class UserHandler implements Handler<WithId> {
  constructor(private readonly users: UserRepository) {}

  handle({ params: { id } }: Call<WithId>): unknown {
    const name = this.users.find(id);
    if (name === undefined) throw new HttpError(404, `No user ${id}`);
    return { id, name };
  }
}

const users: Module = (app) => {
  app.container.class(UserRepository).class(UserHandler, [UserRepository]);
  app.get('/users/:id', service(UserHandler));
};

const client = await testClient(
  new Application(new ExpressEngine()).install(users),
);
try {
  console.log(await (await client.get('/users/7')).json()); // { id: '7', name: 'Ada' }
} finally {
  await client.close();
}
```

A handler class says which fields of the call it needs from its route, by name: `Call<{ params: { id: string } }>` for a
parameter in the path, and `Call<{ input: { body: NewUser } }>` for what a [schema](requests.md#declare-the-input) returned.
Everything else is on every call, so a handler that needs neither takes a plain `Call`.

`service()` is what tells kiota to resolve rather than call: without it, a key is refused when the route is added. In
TypeScript, `service(UserHandler)` is checked against the route, so a class without a `handle` method, or one that needs
an `id` on a route without `:id`, doesn't compile.
`handle` can be a method or a field (`handle = (call) => ...`). `start` checks that every key named with `service()` is
registered, and fails naming the missing ones, so a forgotten registration fails at boot.

## A scope per request

Each request gets a new [scope](di/resolution.md#scopes). It holds the engine's request and response as [scope
values](di/resolution.md#scope-values), under the engine's `requestKey` and `responseKey` (`ExpressRequestKey` and
`ExpressResponseKey` for Express), so scoped services can depend on them. The scope is disposed once the response has been
sent (or the client went away), or the handler failed, so a scoped transaction or connection is always closed.
`service(key)` resolves the handler from that scope, which is why any lifetime works for it.

The scope also holds the call itself, under `CallKey`, for a scoped service that needs to know what the request is, such
as one that finds the tenant in a header. It is the call the request started with, so its `input` is empty.

### The engine's own objects

Handlers, interceptors and modules name no engine, and run on each. What a call doesn't cover, such as Express's
`res.cookie` or Fastify's `request.ip`, is on the engine's own request and response, which the scope holds under the
engine's keys, with their types:

| Engine          | Request             | Response             |
| --------------- | ------------------- | -------------------- |
| `ExpressEngine` | `ExpressRequestKey` | `ExpressResponseKey` |
| `FastifyEngine` | `FastifyRequestKey` | `FastifyReplyKey`    |
| `NodeEngine`    | `NodeRequestKey`    | `NodeResponseKey`    |
| `TestEngine`    | `TestRequestKey`    | `TestResponseKey`    |

Take them with [`inject`](#functions-with-inject), `inject([ExpressRequestKey], (request) => request.ip)`, or with
`call.scope.get(ExpressRequestKey)`. The first is the better one: on another engine, `start` fails and names the key,
rather than each request.

## Choosing how a handler gets what it needs

Which lifetime to give a handler depends on what it needs, and the same choice applies to interceptor services:

| Way                                             | Lifetime    | Use it when                                                                  |
| ----------------------------------------------- | ----------- | ---------------------------------------------------------------------------- |
| Read the request from the call (above)          | `singleton` | The default: its services live as long as the app (repositories, clients).   |
| Take request-scoped services in the constructor | `scoped`    | Every request needs a service of its own, such as a transaction or the user. |
| Resolve them from `call.scope` in `handle`      | `singleton` | Only some requests, or one branch, need a request-scoped service.            |
| A function with `inject([...], fn)`             | none        | A function handler that takes services, checked by `start` like a class.     |
| A function or a plain object, without `service` | none        | The route is small, or its dependencies don't need the container.            |

**Read the request from the call.** Start here. The constructor takes what lives as long as the app, and `handle` reads
everything about the request from the call: `params`, `query` and `headers` (see [Reading the
request](requests.md#reading-the-request)), `call.readBody(schema)` for the body. `start` builds every singleton while
it builds the container (see [building at startup](di/building.md#building-at-startup)), so a handler whose dependencies
are missing or broken fails at boot, not on the first request. A singleton can't take a request-scoped service in its
constructor: the [scope rule](di/resolution.md#the-scope-rule) forbids it, and `start` fails with a `ScopeError` if one
does. That includes the request itself (`ExpressRequestKey`), which is why it comes through the call.

**Take request-scoped services in the constructor.** When every request needs a service that lives for that request
only, such as a transaction or unit of work that the scope commits as it closes, or the current user built from the
request, register the handler as `scoped` and take the service in its constructor. The handler is then built for each
request, from that request's scope, so its dependencies are plain constructor parameters and a test passes them in. It
costs one construction per request. `start` doesn't build scoped services, but it does check the keys that `class` and
`factory` registrations [name](di/building.md#what-build-checks), so a missing one fails at boot; a factory that throws
still shows up on the first request, or in a test with [`testClient`](testing.md). Keep reading the request from the call even here,
rather than taking `ExpressRequestKey` in the constructor: the handler then works with any call it's given.
[Interceptors](interceptors.md#pass-on-what-an-interceptor-found) shows an interceptor handing such a handler the
signed-in user.

**Resolve from `call.scope`.** When only one branch of a handler needs a request-scoped service, or a handler would need
many that most requests don't use, keep it a singleton and resolve them inside `handle` with `call.scope.get(Key)`. Only
the requests that reach that line build the service. The price is that the dependency no longer shows in the
constructor, and nothing checks it until that line runs (see [what `start` checks](#what-start-checks)), so prefer the
constructor when every request needs it.

**A function with `inject`.** `inject(keys, fn)` names the services a function handler takes, up front, so `start`
checks them as it checks `service()` keys, and the handler stays a function. Each request resolves them from its scope,
in the order of `keys`, and passes them before the call, so any lifetime works, scoped services included (see
[below](#functions-with-inject)).

**A function or a plain object.** `app.get('/health', () => 'ok')` needs no class and no registration. A function
reaches services through `call.scope` and module variables, as in the [quick
start](application.md#create-and-start-an-application), but `start` can't see what it resolves. Wrap it in `inject`, or
move to `service()`, once a handler has dependencies worth injecting, a test should swap them (see
[Testing](testing.md)), or it resolves anything from `call.scope`. A `transient` handler service also works, but it is
built on every resolve and gains nothing over `scoped`.

The second and third ways side by side, with a transaction that the scope commits once the response is sent:

```ts
import {
  Application,
  service,
  type Call,
  type Handler,
  type Module,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

class Database {
  readonly log: string[] = [];
}

class Transaction implements Disposable {
  constructor(private readonly db: Database) {
    db.log.push('begin');
  }
  insert(row: string): void {
    this.db.log.push(`insert ${row}`);
  }
  [Symbol.dispose](): void {
    this.db.log.push('commit');
  }
}

// Every request writes, so the transaction comes through the constructor.
class CreateOrderHandler implements Handler<{ params: { id: string } }> {
  constructor(private readonly tx: Transaction) {}

  handle({ params }: Call<{ params: { id: string } }>): unknown {
    this.tx.insert(`order ${params.id}`);
    return 'created';
  }
}

// Only a refresh writes, so the handler stays a singleton and asks the scope.
class OrderReportHandler implements Handler {
  handle({ query, scope }: Call): unknown {
    if (!query.has('refresh')) return 'cached report';
    scope.get(Transaction).insert('report');
    return 'fresh report';
  }
}

const orders: Module = (app) => {
  app.container
    .class(Database)
    .class(Transaction, [Database], { lifetime: 'scoped' })
    .class(CreateOrderHandler, [Transaction], { lifetime: 'scoped' })
    .class(OrderReportHandler);
  app
    .post('/orders/:id', service(CreateOrderHandler))
    .get('/orders/report', service(OrderReportHandler));
};

const app = new Application(new ExpressEngine()).install(orders);
const client = await testClient(app);
try {
  const { log } = app.container.get(Database);

  await client.post('/orders/7');
  console.log(log); // [ 'begin', 'insert order 7', 'commit' ]
  await client.get('/orders/report');
  console.log(log.length); // 3: no transaction for a cached report
  await client.get('/orders/report?refresh');
  console.log(log.slice(3)); // [ 'begin', 'insert report', 'commit' ]
} finally {
  await client.close();
}
```

## Functions with `inject`

`inject([ProductService], (products, call) => ...)` gives a function handler its services as arguments. The keys are a
list, as you would name them for `call.scope.get`: each types its argument. The call comes after them, typed from the route as a plain function
handler's is, and the [typed return check](responses.md#at-compile-time) applies to what it returns.

```ts
import { Application, Token, inject } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

class ProductService {
  find(id: string): { id: string; title: string } {
    return { id, title: `Product ${id}` };
  }
}
const Currency = new Token<string>('Currency');

const engine = new TestEngine();
const app = new Application(engine).get(
  '/products/:id',
  inject([ProductService, Currency], (products, currency, call) => ({
    ...products.find(call.params.id),
    currency,
  })),
);
app.container.class(ProductService).value(Currency, 'EUR');
await app.start();

console.log((await engine.get('/products/7')).body); // { id: '7', title: 'Product 7', currency: 'EUR' }
await app.stop();
```

Forget a registration and `start` fails, before any request, as it does for a `service()` key:

```ts
import { Application, inject } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

class ProductService {}

const app = new Application(new TestEngine()).get(
  '/products',
  inject([ProductService], () => []),
);

try {
  await app.start();
} catch (error) {
  console.log((error as Error).message); // Routes use services that are not registered: ProductService.
}
```

The request's own values count as registered: the engine's request and response keys, and keys an interceptor gives the
scope that a module names with [`app.declareScopeValue`](interceptors.md#pass-on-what-an-interceptor-found). An
interceptor function takes `inject` too, with the services before `call` and `next`:
`inject([Auth], (auth, call, next) => ...)`.

Passed straight to `intercept`, a route's options or a route method, an `inject` function gets the types of `call` and
`next` from where it goes. One kept in a variable of its own, such as an interceptor exported for several groups, has no
such place, so `call` and `next` would be `unknown`: give the variable its type instead, and the parameters follow.

```ts
import {
  Application,
  HttpError,
  Token,
  inject,
  type InterceptorFunction,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const Role = new Token<'admin' | 'staff'>('Role');

// The type of the variable types `call` and `next`.
export const adminsOnly: InterceptorFunction = inject(
  [Role],
  (role, call, next) => {
    if (role !== 'admin') throw new HttpError(403, 'Only admins can do this');
    return next.handle(call);
  },
);

const engine = new TestEngine();
const app = new Application(engine)
  .intercept((call, next) => {
    call.scope.value(
      Role,
      call.headers.get('x-role') === 'admin' ? 'admin' : 'staff',
    );
    return next.handle(call);
  })
  .declareScopeValue(Role)
  .get('/settings', { interceptors: [adminsOnly] }, () => 'secret');
try {
  await app.start();
  console.log((await engine.get('/settings')).status); // 403
  const admin = await engine.get('/settings', {
    headers: { 'x-role': 'admin' },
  });
  console.log(admin.status); // 200
} finally {
  await app.stop();
}
```

`inject` checks that the keys are registered, and building the container builds the singletons among them; what a scoped
service's factory resolves is still found on the first request (see [the table below](#what-start-checks)). To call an
`inject` handler in a unit test, give it a [`testCall`](testing.md) whose `container` has the services (or test
doubles) registered: `handler(testCall({ container }))`.

## What `start` checks

`start` turns a forgotten registration into an error at boot only where it can see the key. Everything else fails on the
first request that reaches it, with a `NotRegisteredError` that the client gets as a `500`.

| What                                                             | Checked by `start`                                  |
| ---------------------------------------------------------------- | --------------------------------------------------- |
| A key named with `service()`, for a handler or an interceptor    | Yes: it must be registered.                         |
| A key named with `inject()`, for a function                      | Yes: it must be registered (or a scope value).      |
| What a singleton's factory resolves, handlers included           | Yes: validation builds every singleton.             |
| The keys a `class` or `factory` registration names, any lifetime | Yes: each must be registered (or a scope value).    |
| What a `scoped` factory resolves from its resolver, `(r) => ...` | No: it is built on the first request that needs it. |
| `call.scope.get(Key)` in a function, a `handle` method or a hook | No: it runs only when a request reaches that line.  |

So prefer `service()` handlers whose dependencies are in the constructor, registered with `class(ctor, deps)`, factories
that name theirs, `factory(key, deps, fn)`, and
functions that name theirs with `inject()`: those are the shapes `start` checks. Keep bare function handlers for routes
that resolve nothing, such as a health check. Where a route does reach the container at request time, through
`call.scope` or a scoped service, a test that calls it with [`testClient`](testing.md) is what finds a missing
registration.
