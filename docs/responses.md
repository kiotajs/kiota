# Responses

> **Package:** `@kiotajs/core`

A handler answers a request by returning a value, which the engine sends, or by responding itself through the engine's
response. This page covers both, setting the status and headers, and hooks that run once each response is sent.

## Return a value

A handler receives the `Call`: what it needs to read the request on any engine (`method`, `path`, `params`, `query`,
`headers`, `input` and `readBody`, see [Reading the request](requests.md#reading-the-request)), the
request's `scope`, and the engine's own `request` and `response` for the rest. **What it returns is the response**, and
the engine sends it, keeping any status or headers the handler set on `call.response`. To set the status and headers on
any engine, return `reply(status, body?, headers?)`: `reply(201, user)`, `reply(204)`. A handler that throws an
`HttpError` answers with that error (see [Handling errors](errors.md)).

## Headers on every response

A header that belongs on every response, whatever answers it, such as a request id or a CORS header, is hard to add
with `reply`: errors are answered outside the interceptors and the handler, by an exception handler, an `HttpError`'s
Problem Details or the 404. `call.setHeader(name, value)` sets it for the request instead, from an interceptor or a
handler, and the app adds it to whatever response it sends:

```ts
import { Application, HttpError } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine)
  .intercept((call, next) => {
    call.setHeader('cache-control', 'no-store');
    return next.handle(call);
  })
  .get('/me', () => ({ name: 'Ada' }))
  .get('/secret', () => {
    throw new HttpError(403);
  });
try {
  await app.start();
  console.log((await engine.get('/me')).headers); // { 'cache-control': 'no-store' }
  console.log((await engine.get('/secret')).headers['cache-control']); // no-store
  console.log((await engine.get('/nowhere')).headers['cache-control']); // no-store
} finally {
  await app.stop();
}
```

Setting a name again replaces its value; names ignore case. A header the response sets itself wins: a `reply`'s
`headers`, an `HttpError`'s `headers`, Problem Details' `content-type`, or one the handler set on `call.response` (on an
engine with `getHeader`, such as Express and `TestEngine`). A name or value the engine couldn't send, such as one with a
line break or a character beyond Latin-1, throws where it is set, and so do `content-length` and `transfer-encoding`,
which the engine sets for each body. A `content-type` set this way goes on every response that doesn't set its own, JSON
ones included, so set it only where that is what you want. The headers aren't sent by a handler that responds itself
through `call.response`, nor with an error the app leaves to the engine (its `500`); set them on `call.response` there.

`call.appendHeader(name, value)` adds a value beside the others rather than give a default, for headers that may repeat:
two cookies, or another `vary` or `link`. A `reply` takes an array for the same: `{ 'set-cookie': ['a=1', 'b=2'] }`.
Cookies always add up, whether they come from `call.appendHeader`, the `reply` or Express's `response.cookie(...)`.

## Streams and files

Return a readable stream (Node.js or web) or a `Blob` to send its bytes, with `reply` for the headers. It is sent as
`application/octet-stream` unless you give a type or the `Blob` has one. The request's scope stays open until the
stream has been sent, and the stream is destroyed when the client goes away. Return the stream itself: what
`file.pipe(response)` returns can't be sent, so after piping, return `responded`.

```ts
import { Readable } from 'node:stream';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine()).get('/orders.csv', () =>
  reply(200, Readable.from(['id,total\n', '7,1200\n']), {
    'content-type': 'text/csv',
    'set-cookie': ['seen=1', 'theme=dark'],
  }),
);

const client = await testClient(app);
try {
  const response = await client.get('/orders.csv');
  console.log(response.headers.getSetCookie()); // [ 'seen=1', 'theme=dark' ]
  console.log((await response.text()).split('\n')[1]); // 7,1200
} finally {
  await client.close();
}
```

## Respond yourself

A handler can respond itself through `call.response`. When it has done so by the time it returns, it can return
nothing. **When it responds later** (such as with `response.sendFile(...)`, which sends the file once it has read it, or
in a callback), **it returns `responded`**, so the engine sends nothing. The app waits for that response to finish (or
the client to go away) before it runs [response hooks](#response-hooks) and closes the request's scope, so a response
sent later can still use scoped services.

A handler that returns nothing (`undefined`) and hasn't responded is answered with `204 No Content` (or with the status
it set, and no body), so a forgotten `return` never leaves the client waiting.

```ts
import { Application, reply, responded } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  .get('/users/:id', ({ params }) => ({ id: params.id }))
  .post('/users', async ({ readBody }) => {
    const created = await readBody((body) => body);
    return reply(201, { created }, { location: '/users/8' });
  })
  .delete('/users/:id', () => {
    // Deleted: nothing to send, so the client gets 204.
  })
  .get('/teapot', ({ response }) => {
    response.status(418).send("I'm a teapot");
  })
  .get('/later', ({ response }) => {
    setTimeout(() => response.send('done'), 10);
    return responded;
  });

const client = await testClient(app);
try {
  console.log(await (await client.get('/users/7')).json()); // { id: '7' }
  console.log((await client.delete('/users/7')).status); // 204
  console.log((await client.get('/teapot')).status); // 418
  console.log(await (await client.get('/later')).text()); // done
} finally {
  await client.close();
}
```

How an engine turns a value into a body is up to the engine: see [the Express engine](express.md) for Express's
rules.

## Check responses against their schemas

A route's `responses` ([Describe routes](routing.md#describe-routes)) document what it sends, for tools such as
[OpenAPI](openapi.md). kiota checks handlers against them in two ways, so they don't drift from the code: at compile
time, from the handler's return type, and, with the app's `responses` option, at run time, from the body it sends.

### At compile time

A function handler or a handler object whose route documents a status with a schema has its return type checked
against it, as JSON sends it: a plain value against the `200` schema, and `reply(status, body)` against its status's
schema (`reply` keeps the status in its type). A `Date`, or anything with `toJSON`, counts as what `toJSON` returns, so
a `Date` fits `z.iso.datetime()`; `undefined` properties count as left out, and `undefined` items in an array as
`null`. A handler that doesn't fit fails to
compile, with an error that names the status, what the schema expects and what the handler returns:

```ts
import { z } from 'zod';
import { Application, HttpError, reply } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

interface OrderRow {
  id: string;
  placedAt: Date;
}
const orders = new Map<string, OrderRow>([
  ['o1', { id: 'o1', placedAt: new Date() }],
]);

const app = new Application(new TestEngine())
  .get(
    '/orders/:id',
    ({ params }) => {
      const order = orders.get(params.id);
      if (order === undefined) throw new HttpError(404);
      return order; // fits Order: placedAt is sent as an ISO string
    },
    { responses: { 200: Order, 404: { description: 'No such order' } } },
  )
  .post('/orders', () => reply(201, { id: 'o2', placedAt: new Date() }), {
    responses: { 201: Order },
  });

// Each of these fails to compile:
// app.get('/bad', () => ({ id: 1 }), { responses: { 200: Order } });
// app.post('/bad', () => reply(201, 'o2'), { responses: { 201: Order } });
console.log(app.routes().length); // 2
```

With a status that may be one of several, as in `reply(found ? 200 : 404, found ? order : problem)`, the types don't
say which body goes with which status, so each body need only fit one of them.

Left unchecked, since the types can't tell: a handler typed to return `unknown` (write `(): unknown => ...` to opt out)
or only `object`, properties typed `any` or `unknown`, a `service(...)` handler, a status that is only a `number`
(`reply(status, body)` with a variable), statuses the route doesn't document with a schema, its groups' `responses`,
binary bodies, streams, `undefined`, `responded` and `HttpError`s. The run-time check covers them.

The check lets a body carry fields its schema doesn't list, as TypeScript lets an object have more properties than its
type names. With the run-time check on, they are dropped before the body is sent (below); to make them fail a test
instead, make the response schemas strict (`z.strictObject`).

### At run time

Set the app's `responses` option and it checks each response against the schema documented for the status it is sent
with. A body that passes is sent as the schema returns it: a `z.object`
drops the fields it doesn't list, so an internal field (a password hash, a cost price) can't leak into a response
whose schema leaves it out. A `z.looseObject` keeps them. Interceptors around the handler see the body the schema
returned, too.

- `'throw'` fails the request with `ResponseValidationError`, as if the handler had thrown it: interceptors see it
  thrown from `next.handle` (so a transaction interceptor rolls back), it is in the log and in `onResponse`'s
  `info.error`, and it is answered with a `500` whose Problem Details say what didn't match: the message as `detail`,
  the route, and each issue under `errors` (as a `400` lists them), so a failing test shows why. Like an `HttpError`, it
  goes only to an [exception handler](errors.md#exception-handlers) for `ResponseValidationError` itself, never to a
  catch-all such as `exception(Error, 500)`. A body the check can't handle (one `JSON.stringify` throws on, such as a
  `BigInt`) fails the request too. Use it in tests, since the `500` tells the client about your schemas.
- `'warn'` logs the mismatch to [`app.log`](logging.md) and sends the failing body as it is. It never fails a request: a
  body the check can't handle is logged too. Each checked response costs a walk to its JSON form and a schema parse.
- `'strip'` only drops the fields the schema doesn't list, without checking anything else: a wrong type goes out as it
  is. It trims by the schema's JSON Schema (as [`@kiotajs/openapi`](openapi.md) documents it), built once per schema,
  so it costs one walk over the body. A schema without JSON Schema (Standard JSON Schema, which Zod 4 has, or the app's
  `toJsonSchema` option, which converts the others) is checked as with `'warn'` instead, and the log says so once. Use it in production, as the leak guard:
  `responses: process.env.NODE_ENV === 'test' ? 'throw' : 'strip'`.
- `'off'`, the default, checks nothing.

What `'strip'` keeps follows the JSON Schema: an object keeps the fields its `properties` list, and the others only when
`additionalProperties` allows them (as for `z.looseObject` and `z.record`); arrays, tuples, `$ref`s and intersections
are followed, and an object under a union keeps the fields any branch lists. A value the schema says nothing about, such
as a `Date` under a string schema, goes out as it is. A field its schema doesn't list is dropped even when the JSON
Schema leaves `additionalProperties` out, which in plain JSON Schema allows it: that matches Zod's `z.object`, and
dropping is the safe side for a leak guard. With a library whose objects keep unknown keys by default, `'warn'` and
`'strip'` can then differ; say so in the schema (an open object) to keep them. The projectors are built as the app
starts, so a schema that can't become a JSON Schema, such as one with `z.date()`, is reported in the log then.

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

// Typed `unknown`, as data from outside the code is, so only the run-time
// check sees what it holds.
const fromCache = (): unknown => ({ id: 42 });

const engine = new TestEngine();
const app = new Application(engine, { responses: 'throw' })
  // A Date is checked as the string JSON makes of it, so this passes.
  .get('/orders/o1', () => ({ id: 'o1', placedAt: new Date() }), {
    responses: { 200: Order },
  })
  .post('/orders', () => reply(201, fromCache()), {
    responses: { 201: Order },
  });
await app.start();
try {
  console.log((await engine.get('/orders/o1')).status); // 200
  const { status, body } = await engine.post('/orders');
  console.log(status, (body as { detail: string }).detail);
  // 500 POST /orders sent 201, which doesn't match its schema:
  //   - id: Invalid input: expected string, received number
  //   - placedAt: Invalid input: expected string, received undefined
} finally {
  await app.stop();
}
```

What is checked:

- **The body as the client gets it.** A value goes through `JSON.stringify` first, so a `Date` is checked as its ISO
  string, which `z.iso.datetime()` accepts, and `toJSON` methods apply. A body that passes is sent as the schema
  returned it, so fields it doesn't list are dropped; one that fails under `'warn'` is sent as the handler returned it.
  Engine settings that change the JSON, such as Express's `json replacer`, aren't applied to what is
  checked.
- **What handlers and exception handlers return**, whether a plain value (with the status set on the response, `200`
  by default) or a `reply(status, body)`. A handler's value is checked as it returns, before the interceptors around it
  see it; a value an interceptor returns instead isn't checked. Nor is a value returned after the handler answered
  through `call.response` itself, since it is never sent, nor the Problem Details kiota makes from an `HttpError`, nor
  the `404` for unmatched requests.
- **Only a status the route documents with a schema**, its own or its groups'. Other statuses, the `default` entry,
  empty bodies, binary bodies (a `Buffer` or `Uint8Array`) and streams are left alone. A string is checked as it is.

The check runs the schema on every response, so it costs time on each request: keep `'throw'` and `'warn'` for tests and
staging unless the cost is fine.

## Response hooks

An interceptor sees what the handler returned or threw, but not the response that was sent: [exception
handlers](errors.md#exception-handlers) and the Problem Details for an `HttpError` are made outside every interceptor.
To log or measure requests by the status the client got, use `app.onResponse((call, info) => ...)`. It runs once each
request is answered, unmatched ones included, with:

- `info.status`, the status sent, or `undefined` when the app left an error to the engine (Express then answers it, by
  default with a `500`);
- `info.error`, what the handler, an interceptor or a service threw, answered or not (absent when nothing threw);
- `info.duration`, in milliseconds since the app began handling the request.

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const log: string[] = [];
const app = new Application(new ExpressEngine())
  .onResponse(({ method, path }, { status, error }) => {
    log.push(
      `${method} ${path} ${String(status)}${error === undefined ? '' : ' (error)'}`,
    );
  })
  .get('/users/:id', () => {
    throw new HttpError(404);
  })
  .get('/', () => 'home');

const client = await testClient(app);
try {
  await client.get('/');
  await client.get('/users/7');
  await client.get('/nowhere');

  console.log(log); // [ 'GET / 200', 'GET /users/7 404 (error)', 'GET /nowhere 404 (error)' ]
} finally {
  await client.close();
}
```

Hooks run once the response is complete (for a handler that responds itself, when it finishes, or when the client goes
away), in the order added, before the request's scope is disposed, so they can still resolve from `call.scope`. The
response is out by then, so a hook can't change it, and an error a hook throws goes to the engine (for Express, to the
app's [log](logging.md)) once the other hooks have run.
