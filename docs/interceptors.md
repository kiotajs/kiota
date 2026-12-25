# Interceptors

> **Package:** `@kiotajs/core`

An interceptor is code that runs around handlers: it can read or change the call, answer without the handler, or
change the response. Use it for what many routes share, such as authentication, envelopes or timing.

## Add an interceptor

`app.intercept(interceptor)` wraps every route's handler. An interceptor receives the call and `next`, a
`Handler` for the rest of the chain: `next.handle(call)` runs the next interceptor and finally the handler, and
resolves to what it returned. Return that, or something else to replace the response; skip `next` to answer without the
handler. What you pass to `next.handle` is the call the rest sees, so an interceptor can hand on a changed one
(`{ ...call, params }`); `readBody` still reads the request the engine received. The first
interceptor added is the outermost, and they all run inside the request's scope, so they can resolve from it too.

Because `next` is a plain `Handler`, a test can call an interceptor with a stub (see [Testing](testing.md)).

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  // Wrap every response in an envelope.
  .intercept(async (call, next) => ({ data: await next.handle(call) }))
  // Turn away requests without a key, before the handler runs.
  .intercept((call, next) => {
    if (call.headers.get('x-api-key') !== 'secret') {
      throw new HttpError(401);
    }
    return next.handle(call);
  })
  .get('/me', () => ({ name: 'kiota' }));

const client = await testClient(app);
try {
  console.log((await client.get('/me')).status); // 401
  const me = await client.get('/me', { headers: { 'x-api-key': 'secret' } });
  console.log(await me.json()); // { data: { name: 'kiota' } }
} finally {
  await client.close();
}
```

## Interceptors as services

Like handlers, an interceptor can be a function, an object with an `intercept(call, next)` method (an `Interceptor`), or
`service(key)` for one resolved from each request's scope. The [same
choices](handlers.md#choosing-how-a-handler-gets-what-it-needs) apply: this one is a singleton that reads the key from
the call.

```ts
import {
  Application,
  HttpError,
  service,
  type Call,
  type Interceptor,
  type Handler,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

class ApiKeys {
  readonly #keys = new Set(['secret']);
  has(key: string | undefined): boolean {
    return key !== undefined && this.#keys.has(key);
  }
}

class RequireApiKey implements Interceptor {
  constructor(private readonly keys: ApiKeys) {}
  intercept(call: Call, next: Handler): unknown {
    if (!this.keys.has(call.headers.get('x-api-key') ?? undefined)) {
      throw new HttpError(401);
    }
    return next.handle(call);
  }
}

const app = new Application(new ExpressEngine())
  .intercept(service(RequireApiKey))
  .get('/', () => 'welcome');
app.container.class(ApiKeys).class(RequireApiKey, [ApiKeys]);

const client = await testClient(app);
try {
  console.log((await client.get('/')).status); // 401
  console.log(
    (await client.get('/', { headers: { 'x-api-key': 'secret' } })).status,
  ); // 200
} finally {
  await client.close();
}
```

## Pass on what an interceptor found

An interceptor that works something out for the handler, such as the signed-in user, hands it on through the request's
scope: `call.scope.value(key, value)` registers it for this request only, under a key the handler asks for. A handler
service registered as `scoped` takes it in its constructor, and a function handler resolves it with `scope.get(key)`:

```ts
import {
  Application,
  HttpError,
  Token,
  service,
  type Call,
  type Interceptor,
  type Handler,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

interface User {
  readonly name: string;
}
const CurrentUser = new Token<User>('CurrentUser');

class Authenticate implements Interceptor {
  intercept(call: Call, next: Handler): unknown {
    const name = call.headers.get('x-user');
    if (name === null) throw new HttpError(401);
    call.scope.value(CurrentUser, { name });
    return next.handle(call);
  }
}

// Built for each request, so it can take the user in its constructor.
class Profile implements Handler {
  constructor(private readonly user: User) {}
  handle(): unknown {
    return { name: this.user.name };
  }
}

const engine = new TestEngine();
const app = new Application(engine)
  // Tells `start` that each request's scope will have it.
  .declareScopeValue(CurrentUser)
  .group('/me', (me) => {
    me.intercept(service(Authenticate))
      .get('/', service(Profile))
      .get(
        '/greeting',
        ({ scope }) => `Hello, ${scope.get(CurrentUser).name}!`,
      );
  });
try {
  app.container
    .class(Authenticate)
    .class(Profile, [CurrentUser], { lifetime: 'scoped' });
  await app.start();

  console.log((await engine.get('/me')).status); // 401
  console.log((await engine.get('/me', { headers: { 'x-user': 'ada' } })).body); // { name: 'ada' }
  console.log(
    (await engine.get('/me/greeting', { headers: { 'x-user': 'ada' } })).body,
  ); // Hello, ada!
} finally {
  await app.stop();
}
```

Put the interceptor on the app, or on the group of routes whose handlers need the value, rather than on each route: a
handler that asks for the user on a route without the interceptor fails on every request with `NotRegisteredError`,
which `start` can't see coming, since the value only exists while a request runs. `app.declareScopeValue(key)` says that
requests will have the key, so that `start` accepts the scoped services and `inject` functions that name it. The handler must be `scoped` (or
resolve the value from `call.scope`), since a singleton is built once, outside any request. Forget it, and `start` fails
with a `ContainerBuildError` that says to make the handler scoped.

## Go by the route

`call.route` is the route that answers the request, as [`app.routes()`](routing.md) lists it: its `method`, its `path` as
you wrote it, and its `docs`. So one interceptor on the app can treat routes by what they say of themselves, such as
checking the user on each route whose [`docs.security`](openapi.md) isn't empty, or label a metric with `/users/:id`
rather than with each URL. It is `undefined` for a request no route matched.

```ts
import { Application, HttpError } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine)
  .intercept((call, next) => {
    // `[]` documents a route that anyone can call.
    const open = call.route?.docs.security?.length === 0;
    if (!open && !call.headers.has('authorization')) throw new HttpError(401);
    return next.handle(call);
  })
  .get('/status', { docs: { security: [] } }, () => 'up')
  .get('/orders/:id', ({ route }) => route?.path);
try {
  await app.start();
  console.log((await engine.get('/status')).body); // up
  console.log((await engine.get('/orders/7')).status); // 401
  const headers = { authorization: 'Bearer abc' };
  console.log((await engine.get('/orders/7', { headers })).body); // /orders/:id
} finally {
  await app.stop();
}
```

## For a route or a group

An interceptor can also apply to one route (`options.interceptors`) or to the routes under a path prefix
(`app.group(prefix, ...)`): see [Group routes](routing.md#group-routes). The app's interceptors run outermost, then each
enclosing group's, then the route's own.

## Unmatched requests and engine middleware

The app's interceptors also run for requests no route matched, around the [404](errors.md). For middleware that must see
every request before routing, such as static files or CORS, use the engine's own: [Express
middleware](express.md#middleware), or [Fastify plugins and hooks](fastify.md#plugins-and-hooks).

To see the response actually sent, such as its status for logs, use a [response hook](responses.md#response-hooks):
an interceptor only sees what the handler returned or threw.

## Details

- An interceptor's `next` runs the rest once: a second `next.handle` rejects with `ApplicationError`, so a retry can't
  run the handler twice in one scope.
- TypeScript requires the call in `next.handle(call)`. Plain JavaScript can leave it out, and `next.handle()` then
  passes on the call the interceptor received.
