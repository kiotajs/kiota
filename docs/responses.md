# Responses

> **Package:** `@kiotajs/core`

A handler answers a request by returning a value, which is sent, or by responding itself through the engine's
response. This page covers both, setting the status and headers, and hooks that run once each response is sent.

## Return a value

A handler receives the `Call`, which [reads the request](requests.md#reading-the-request) and holds its `scope`. **What
it returns is the response.** To set the status and headers too, return `reply(status, body?, headers?)`: `reply(201,
user)`, `reply(204)`. Those the handler set on [the engine's own response](handlers.md#the-engines-own-objects) are sent
as well. A handler that throws an `HttpError` answers with that error (see [Handling errors](errors.md)).

The value decides the body, the same way on every engine:

| Value                                                                         | Sent as                                                     | `content-type`                              |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| A string                                                                      | Its text, in UTF-8                                          | `text/plain; charset=utf-8`                 |
| Bytes: a `Buffer`, a `Uint8Array` or another typed array, or an `ArrayBuffer` | The bytes as they are                                       | `application/octet-stream`                  |
| A readable stream (Node.js or web), or a `Blob`                               | Its bytes: see [Streams and files](#streams-and-files)      | The `Blob`'s, or `application/octet-stream` |
| `undefined`                                                                   | No body, with a `204` unless the handler set another status | None                                        |
| Anything else, `null` included                                                | JSON                                                        | `application/json; charset=utf-8`           |

A type the response sets itself wins over these: a string is `text/plain` so that one that echoes input is never served
as HTML, unless you say so. Text and JSON are always UTF-8, whatever charset the type names. A `204`, `205` or `304` has
no body in HTTP, so one returned with it isn't sent. Nor is one returned for a `HEAD` request, which runs the `GET`
route: its response has the same headers.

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
  console.log((await engine.get('/me')).headers['cache-control']); // no-store
  console.log((await engine.get('/secret')).headers['cache-control']); // no-store
  console.log((await engine.get('/nowhere')).headers['cache-control']); // no-store
} finally {
  await app.stop();
}
```

Setting a name again replaces its value; names ignore case. A header the response sets itself wins: a `reply`'s
`headers`, an `HttpError`'s `headers`, Problem Details' `content-type`, or one the handler set on the engine's response.
A name or value HTTP can't carry, such as one with a line break or a character beyond Latin-1, throws where it is set,
and so do `content-length` and `transfer-encoding`, which follow from each body. A `content-type` set this way goes on
every response that doesn't set its own, JSON ones included, so set it only where that is what you want. The headers
aren't sent by a handler that responds itself through the engine's response, nor with the `500` for [an error nothing
answers](errors.md#errors-nothing-answers); set them on that response there.

`call.appendHeader(name, value)` adds a value beside the others rather than give a default, for headers that may repeat:
two cookies, or another `vary` or `link`. A `reply` takes an array for the same: `{ 'set-cookie': ['a=1', 'b=2'] }`.
Cookies always add up, whether they come from `call.appendHeader`, the `reply` or Express's `response.cookie(...)`.

## Streams and files

Return a readable stream (Node.js or web) or a `Blob` to send its bytes, with `reply` for the headers. The headers go
out with its first chunk, so one that fails before it, such as a file that isn't there, is answered as an error; one
that fails later cuts the connection, so the client sees that the response is incomplete. The request's scope stays open
until the stream has been sent, and the stream is destroyed when the client goes away, or when an interceptor answers
with something else and nothing began to read it. Return the stream itself: what `file.pipe(response)` returns can't be
sent, so after piping, return `respondsItself`.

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

A handler can respond itself through [the engine's own response](handlers.md#the-engines-own-objects). When it has done
so by the time it returns, it can return nothing. **When it responds later** (such as with `response.sendFile(...)`,
which sends the file once it has read it, or in a callback), **it returns `respondsItself`**, so the application sends
nothing. The app waits for that response to finish (or the client to go away) before it runs [response
hooks](#response-hooks) and closes the request's scope, so a response sent later can still use scoped services.

A handler that returns nothing (`undefined`) and hasn't responded is answered with `204 No Content` (or with the status
it set, and no body), so a forgotten `return` never leaves the client waiting.

```ts
import { Application, inject, reply, respondsItself } from '@kiotajs/core';
import { ExpressEngine, ExpressResponseKey } from '@kiotajs/express';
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
  .get(
    '/teapot',
    inject([ExpressResponseKey], (response) => {
      response.status(418).send("I'm a teapot");
    }),
  )
  .get(
    '/later',
    inject([ExpressResponseKey], (response) => {
      setTimeout(() => response.send('done'), 10);
      return respondsItself;
    }),
  );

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

## Check responses against their schemas

A route's `responses` ([Describe routes](routing.md#describe-routes)) document what it sends, for tools such as
[OpenAPI](openapi.md). kiota checks handlers against them in two ways, so they don't drift from the code: at compile
time, from the handler's return type, and at run time, from the body it sends.

### At compile time

A handler of any kind, a function, an object or a `service(...)` class, whose route documents a status with a schema has
its return type checked against it, as JSON sends it: a plain value against the `200` schema, and `reply(status, body)`
against its status's schema (`reply` keeps the status in its type). A `Date`, or anything with `toJSON`, counts as what
`toJSON` returns, so a `Date` fits `z.iso.datetime()`; `undefined` properties count as left out, and `undefined` items
in an array as `null`. A handler that doesn't fit fails to compile. The error is long, but its last line names the status
and each field that is wrong, such as `"cart.total: is missing"`:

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
    { responses: { 200: Order, 404: { description: 'No such order' } } },
    ({ params }) => {
      const order = orders.get(params.id);
      if (order === undefined) throw new HttpError(404);
      return order; // fits Order: placedAt is sent as an ISO string
    },
  )
  .post('/orders', { responses: { 201: Order } }, () =>
    reply(201, { id: 'o2', placedAt: new Date() }),
  );

// Each of these fails to compile:
// app.get('/bad', { responses: { 200: Order } }, () => ({ id: 1 }));
// app.post('/bad', { responses: { 201: Order } }, () => reply(201, 'o2'));
// app.post('/bad', { responses: { 201: Order } }, () => orders.get('o1'));
console.log(app.routes().length); // 2
```

With a status that may be one of several, as in `reply(found ? 200 : 404, found ? order : problem)`, the types don't
say which body goes with which status, so each body need only fit one of them.

A route that documents a success (a `2xx` status) must answer with one it documents. So the last handler above doesn't
compile: a plain value is sent with `200`, and only `reply(201, ...)` sends a `201`. The types don't see a status that is
set on [the engine's own response](handlers.md#the-engines-own-objects), nor one that a group documents, so there use
`reply`, or list the status on the route.

Left unchecked, since the types can't tell: a handler typed to return `unknown` (write `(): unknown => ...` to opt out)
or only `object`, properties typed `any`, a status that is only a `number` (`reply(status, body)` with a variable),
other statuses the route doesn't document with a schema, its groups' `responses`, binary bodies, streams, `undefined`,
`respondsItself` and `HttpError`s. The run-time check covers the first three.

The check lets a body carry fields its schema doesn't list, as TypeScript lets an object have more properties than its
type names. The run-time check drops them before the body is sent (below); to make them fail instead, make the
response schemas strict (`z.strictObject`).

### At run time

The app checks each response against the schema documented for the status it is sent with. A body that passes is sent as
the schema returns it, defaults and transforms applied. A `z.object` drops the fields it doesn't list: an internal field
(a password hash, a cost price) can't leak into a response whose schema leaves it out. A `z.looseObject` keeps them.
Interceptors around the handler see the body the schema returned, too. The app's `onResponseMismatch` option says what a
mismatch does:

- `'throw'`, the default, fails the request with `ResponseValidationError`, as if the handler had thrown it:
  interceptors see it thrown from `next.handle` (so a transaction interceptor rolls back), your [exception
  handlers](errors.md#exception-handlers) can answer it, and otherwise it is logged and answered with a `500` that says
  nothing about your schemas. `TestEngine` rejects with it, so a failing test shows what didn't match. A body the check
  can't handle (one `JSON.stringify` throws on, such as a `BigInt`) fails the request too.
- `'warn'` logs the mismatch to [`app.log`](logging.md) and sends the failing body as it is, fields the schema doesn't
  list included. It never fails a request: a body the check can't handle is logged too. Use it while you add schemas to
  an app that already has clients.
- **A function** `(error, body, call) => ...` decides for each mismatch, [as below](#decide-for-each-mismatch).

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const Order = z.object({ id: z.string(), placedAt: z.iso.datetime() });

// Typed `unknown`, as data from outside the code is, so only the run-time
// check sees what it holds.
const fromCache = (): unknown => ({ id: 42 });

const engine = new TestEngine();
const app = new Application(engine)
  // A Date is checked as the string JSON makes of it, so this passes.
  .get('/orders/o1', { responses: { 200: Order } }, () => ({
    id: 'o1',
    placedAt: new Date(),
  }))
  .post('/orders', { responses: { 201: Order } }, () =>
    reply(201, fromCache()),
  );
await app.start();
try {
  console.log((await engine.get('/orders/o1')).status); // 200
  await engine.post('/orders');
} catch (error) {
  console.log((error as Error).message);
  // POST /orders sent 201, which doesn't match its schema:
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
- **What handlers and exception handlers return**, whether a plain value (with the status set on the response, `200`
  by default) or a `reply(status, body)`. A handler's value is checked as it returns, before the interceptors around it
  see it.
- **What an interceptor sends instead**: its own answer, or the handler's with another body or status. A body the
  interceptors pass on isn't checked twice, but a copy of it (`{ ...body, extra }`) is, so a schema that transforms
  must accept what it returns if an interceptor copies its bodies. An interceptor that changes the object it was given,
  rather than a copy, isn't noticed.
- **A success the route doesn't document.** When the route or its groups list a `2xx` status, a body sent with another
  `2xx` is checked against the `default` response, and is a mismatch without one, whatever it holds, since nothing says
  which of its fields may go out. The error lists the documented ones in `documented`. It is the handler's own status
  that counts, so a handler returns `reply(201, body)` itself rather than leave the `201` to an interceptor. A route
  that documents no success isn't held to this.
- **Otherwise, only a status the route documents with a schema**, its own or its groups'. Other statuses, empty bodies,
  binary bodies (a `Buffer` or `Uint8Array`) and streams are left alone. A string is checked as it is. Nor is anything
  checked that is never sent (a value returned after the handler answered through the engine's response itself), nor the
  Problem Details kiota makes from an `HttpError`, nor the `404` or `405` for unmatched requests.

Each checked response costs a walk to its JSON form and a run of the schema. Where that matters, on a route that sends
very large lists, say, document the status without a schema (`{ description }`).

### Decide for each mismatch

Both have a cost in production. `'warn'` can send a field nobody was to see, and `'throw'` answers a `500` for an order
that was saved, so the client may place it again. A function chooses for each: it gets the `ResponseValidationError`,
the body as the client would have got it, and the call. Throw (or return) the error to fail the request, or return what
to send instead: a body, which keeps the response's status and headers, a `reply(...)`, or nothing, for no body. What it
returns isn't checked, so name the fields it sends rather than spread the body:

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { TestEngine, testLogger } from '@kiotajs/testing';

const Order = z.object({ id: z.string(), total: z.number() });
// Typed `unknown`, as data from outside the code is.
const saved = (): unknown => ({ id: 'o1', total: '25', costPrice: 9 });

const log = testLogger();
const engine = new TestEngine();
const app = new Application(engine, {
  log,
  onResponseMismatch: (error, body, call) => {
    // Nothing was changed: fail, and the client can ask again.
    if (call.method === 'GET') throw error;
    // The work is done: say so, with nothing but the id.
    call.log.error({ err: error }, 'A saved change had a wrong response');
    return { id: (body as { id?: unknown }).id };
  },
}).post('/orders', { responses: { 201: Order } }, () => reply(201, saved()));
try {
  await app.start();
  const { status, body } = await engine.post('/orders');
  console.log(status, body); // 201 { id: 'o1' }
} finally {
  await app.stop();
}
```

`call.route` tells routes apart, by `path` or by what their `docs` say. A body the check can't handle fails the request,
as with `'throw'`.

### The content type

A route's `responses` say which type a body is sent with, so the document and the response agree:

- the `contentType` a status gives, such as `200: { contentType: 'text/csv' }` for a handler that returns the text;
- the `default` response's, for a `2xx` the route doesn't list though it lists another. Binary bodies and streams don't
  take it when `default` has a schema: nothing checks that they are what it describes;
- without one, `application/problem+json` for a JSON body with an error status (`4xx` or `5xx`), and otherwise the one
  [its value has](#return-a-value).

A type the response sets itself wins: in a `reply`'s headers, through `call.setHeader` or the engine's response, or a
`Blob`'s own. A string whose status gives both a schema and a JSON `contentType` is sent as a JSON string, in quotes.
Without a schema it is sent as it is, for a handler that returns JSON text.

## Response hooks

An interceptor sees what the handler returned or threw, but not the response that was sent: [exception
handlers](errors.md#exception-handlers) and the Problem Details for an `HttpError` are made outside every interceptor.
To log or measure requests by the status the client got, use `app.onResponse((call, info) => ...)`. It runs once each
request is answered, unmatched ones included, with:

- `info.status`, the status sent, or `undefined` for [an error nothing in the app
  answered](errors.md#errors-nothing-answers), which is answered after the hooks, by default with a `500`;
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
response is out by then, so a hook can't change it, and an error a hook throws is written to the app's
[log](logging.md) once the other hooks have run.

## Answer 304 when nothing changed

`etag()` is an interceptor for what clients read again and again, such as a product catalog. It sends each `200` answer
to a `GET` with an `ETag`, a hash of the body. A client that sends the tag back in `If-None-Match`, as browsers do on
their own, gets a `304` without the body while it is the same:

```ts
import { Application, etag } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine).group('/products', (products) => {
  products.intercept(etag()).get('/', () => [{ id: 1, title: 'T-shirt' }]);
});
try {
  await app.start();
  const first = await engine.get('/products');
  const again = await engine.get('/products', {
    headers: { 'if-none-match': String(first.headers.etag) },
  });
  console.log(first.status, again.status); // 200 304
} finally {
  await app.stop();
}
```

The handler still runs, so this saves the transfer and not the work. An `etag` header of your own is kept, from a
`reply` or `call.setHeader`, such as one made of a version column. A stream or a `Blob` gets no tag, since the
interceptor would have to read it. Set another status than `200` with `reply(...)` here: the interceptor doesn't see one
set on the engine's response.
