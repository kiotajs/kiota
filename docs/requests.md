# Requests

> **Package:** `@kiotajs/core`

A handler receives the request as a `Call`, which reads the method, path, path parameters, query, headers and body the
same way on every engine, and checks parameters, the query and bodies against a schema you choose.

## Reading the request

The call has these members for reading the request, in web-standard types:

| Member                | What it is                                                                           |
| --------------------- | ------------------------------------------------------------------------------------ |
| `method`              | The method, in capitals: `'GET'`.                                                    |
| `path`                | The path without the query string: `'/users/7'`.                                     |
| `params`              | The route's path parameters as strings: `{ id: '7' }` for `/users/:id`.              |
| `query`               | The query string as a `URLSearchParams`: `query.get('page')`, `query.getAll('tag')`. |
| `headers`             | The headers as a `Headers`: `headers.get('x-user')`, in any case.                    |
| `param(name, schema)` | The path parameter `name`, checked against `schema` (optional).                      |
| `parseQuery(schema)`  | The query string, checked against `schema`.                                          |
| `receive(schema)`     | The body, checked against `schema`: see [Receiving the body](#receiving-the-body).   |

A function handler's `params` is typed from its route's path, and its group's prefixes: on `/users/:id`, `params.id`
is a `string`, and a name the path doesn't declare doesn't compile. A parameter inside braces (`/users{/:id}`) is
optional. A handler class, which doesn't know its path, gets `Readonly<Record<string, string>>`.

`param(name)` returns the parameter as a string. On a route whose path is known, `name` must be one of its parameters,
so `param('idd')` on `/users/:id` doesn't compile. With a schema, it takes the same schemas as `receive`, a Standard
Schema such as `z.coerce.number()` or a function, and resolves to the checked value. `parseQuery(schema)` checks the
whole query string the same way: the schema gets an object with a string for each key given once, and an array of
strings for a key given more than once, so a list that may have one entry should accept both. A missing parameter, or a
parameter or query the schema refuses, answers `400` with Problem Details whose `errors` name what was wrong, so a
handler never sees a bad id or page:

```ts
import { z } from 'zod';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const Page = z.object({ page: z.coerce.number().int().min(1).default(1) });

const app = new Application(new ExpressEngine()).get(
  '/users/:id/posts',
  async ({ param, parseQuery, headers }) => {
    const id = await param('id', z.coerce.number().int().positive());
    const { page } = await parseQuery(Page);
    return { id, page, lang: headers.get('accept-language') };
  },
);

const client = await testClient(app);
try {
  const posts = await client.get('/users/7/posts?page=2', {
    headers: { 'accept-language': 'sw' },
  });
  console.log(await posts.json()); // { id: 7, page: 2, lang: 'sw' }

  const invalid = await client.get('/users/abc/posts');
  console.log(invalid.status, await invalid.json());
  // 400 { errors: [{ message: 'Invalid input: expected number, received NaN', path: ['id'] }], detail: 'The path parameter "id" is invalid.', ... }

  const badPage = await client.get('/users/7/posts?page=0');
  console.log(badPage.status, await badPage.json());
  // 400 { errors: [{ message: 'Too small: expected number to be >=1', path: ['page'] }], detail: 'The query string is invalid.', ... }
} finally {
  await client.close();
}
```

Code that only uses these members works on any engine, so a module typed `Module` (with `unknown` request and response)
can serve real routes, and a unit test hands it a [`testCall`](testing.md) without faking the engine's request. Reach
for `call.request` for what they don't cover, such as cookies or the client's address.

## Receiving the body

`call.receive(schema)` reads the request body, checks it, and returns it typed. `schema` is either:

- a [Standard Schema](https://standardschema.dev), which Zod, Valibot, ArkType and others implement, so you bring the
  validation library you like and kiota depends on none;
- or a function, sync or async, that takes the body and returns it typed, throwing when it is invalid.

An invalid body answers `400 Bad Request` with Problem Details that list each problem under `errors`, with its message
and its path in the body. The handler doesn't run past `receive`. The engine reads the body once per request, so
`receive` can be called more than once.

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const NewUser = z.object({
  name: z.string().min(1),
  email: z.email(),
});

const app = new Application(new ExpressEngine()).post(
  '/users',
  async (call) => {
    const user = await call.receive(NewUser); // { name: string; email: string }
    return reply(201, { id: 7, ...user });
  },
);

const client = await testClient(app);
try {
  const created = await client.post('/users', {
    json: { name: 'Ada', email: 'ada@example.com' },
  });
  console.log(await created.json()); // { id: 7, name: 'Ada', email: 'ada@example.com' }
  const invalid = await client.post('/users', {
    json: { name: '', email: 'nope' },
  });
  console.log(invalid.status, await invalid.json());
  // 400 { errors: [{ message: '...', path: ['name'] }, { message: 'Invalid email address', path: ['email'] }], title: 'Bad Request', ... }
} finally {
  await client.close();
}
```

A function works without any library. Whatever it throws becomes the `400`, except an `HttpError`, which is sent as is:

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const parseNote = (body: unknown): { text: string } => {
  const text = (body as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string') throw new Error('Expected a text');
  return { text };
};

const app = new Application(new ExpressEngine()).post(
  '/notes',
  async (call) => {
    const note = await call.receive(parseNote); // { text: string }
    return { saved: note.text };
  },
);

const client = await testClient(app);
try {
  console.log(
    await (await client.post('/notes', { json: { text: 'hi' } })).json(),
  ); // { saved: 'hi' }
  const invalid = await client.post('/notes', { json: { text: 7 } });
  console.log(invalid.status, await invalid.json());
  // 400 { errors: [{ message: 'Expected a text', path: [] }], title: 'Bad Request', ... }
} finally {
  await client.close();
}
```

### The raw bytes

`call.rawBody()` resolves to the body's bytes exactly as they arrived (a `Uint8Array`, empty when there is no body),
whether or not `receive` read the body too. A webhook's signature covers those bytes, and not the parsed value, which
can differ in spacing or key order. It rejects with an `ApplicationError` when the engine didn't keep them: see
[Raw request bodies](express.md#raw-request-bodies) for Express, and the [webhook recipe](recipes.md#webhooks).

## Declare the input in the route options

A route can declare its input instead of passing schemas in the handler: `body`, `query` and `params` in its options.
The app checks each one before the handler runs (after the [interceptors](interceptors.md), so they can answer first),
and answers `400` with Problem Details as above when one fails. The handler then gets the checked values, typed from the
schemas:

- `receive()` and `parseQuery()`, with no argument, return the checked body and query. Passing a schema still works.
- `params` holds what the `params` schema returned, such as a number id. Interceptors see the strings.

Declared schemas are also what tools such as an OpenAPI generator read, through [`app.routes()`](routing.md#describe-routes),
so the documentation and the validation can't drift apart.

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const NewItem = z.object({ name: z.string(), quantity: z.number().int() });

const app = new Application(new ExpressEngine()).post(
  '/carts/:cartId/items',
  async ({ params, receive }) => {
    const item = await receive(); // { name: string; quantity: number }
    return reply(201, { cart: params.cartId + 1, ...item }); // cartId is a number
  },
  {
    params: z.object({ cartId: z.coerce.number().int() }),
    body: NewItem,
  },
);

const client = await testClient(app);
try {
  const added = await client.post('/carts/7/items', {
    json: { name: 'tea', quantity: 2 },
  });
  console.log(added.status, await added.json()); // 201 { cart: 8, name: 'tea', quantity: 2 }
  console.log((await client.post('/carts/x/items', { json: {} })).status); // 400
} finally {
  await client.close();
}
```

The checks run in order: path parameters, then the query, then the body, and the first that fails answers. A handler
written for a plain `Call`, such as a `service()` class, still fits a route that declares a body or a query; it reads the
body by passing a schema itself. A `params` schema changes what `params` holds, so such a handler doesn't compile on a
route that declares one: type its call with the checked values, such as `Call<Req, Res, { id: number }>`.

TypeScript reads the schemas before it types the handler, except when the options hold an inline interceptor whose
parameters aren't typed: then it types the handler first, without them. Give such an interceptor typed parameters
(`(call: Call, next: RequestHandler) => ...`), or define it apart.

## When the client goes away

`call.signal` is an `AbortSignal` that aborts when the client goes away before the response is complete: it closed the
connection (a closed tab, a client timeout), or `stop` closed it after its `timeout`. Pass it to slow work that takes a
signal, such as `fetch` or a database driver, so the work stops with the request instead of running on for nobody:

```ts
import { Application } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine).get('/report', async ({ signal }) => {
  // Stands in for slow work that takes a signal, such as
  // fetch(url, { signal }): it rejects with signal.reason on abort.
  await new Promise((resolve, reject) => {
    // A signal aborted already fires no 'abort' event: check it first.
    signal.throwIfAborted();
    const timer = setTimeout(resolve, 60_000);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    });
  });
  return 'report';
});

await app.start();
const client = new AbortController();
const pending = engine.get('/report', { signal: client.signal });
client.abort(); // the client leaves: the handler's work stops
console.log((await pending).sent); // false: there was nobody to answer
await app.stop();
```

When the error that ends the request is the signal's `reason` (what `fetch` and `signal.throwIfAborted()` reject with),
the app ends the request quietly: there is nobody to answer, so it isn't logged as a failure or left to the engine, and
`onResponse` hooks get it as `error` with no `status`. Any other error is handled as usual. The signal never aborts once
the response is complete, nor on an engine that can't tell (`HttpEngine.signal` is optional; Express and `TestEngine`
have it). In unit tests, `testCall({ signal })` takes the signal to use.

## Details

- The call asks the engine about the request (`readRequest`) the first time `method`, `path`, `params`, `query`,
  `headers` or `param` is read, once per request; a request that reads none costs nothing. An interceptor that passes
  on a changed call (`{ ...call, request }`) copies those values as they are then, and the copy's `receive` and `param`
  still read the request the engine received: override them in the copy too to change what they read.
