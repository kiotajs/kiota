# Requests

> **Package:** `@kiotajs/core`

A handler receives the request as a `Call`, which reads the method, path, path parameters, query, headers and body the
same way on every engine, and holds the input its route's schemas checked.

## Reading the request

The call has these members for reading the request, in web-standard types:

| Member              | What it is                                                                           |
| ------------------- | ------------------------------------------------------------------------------------ |
| `method`            | The method, in capitals: `'GET'`.                                                    |
| `path`              | The path without the query string: `'/users/7'`.                                     |
| `params`            | The route's path parameters as strings: `{ id: '7' }` for `/users/:id`.              |
| `query`             | The query string as a `URLSearchParams`: `query.get('page')`, `query.getAll('tag')`. |
| `headers`           | The headers as a `Headers`: `headers.get('x-user')`, in any case.                    |
| `param(name)`       | The path parameter `name`, as a string.                                              |
| `input`             | What the route's schemas checked: see [Declare the input](#declare-the-input).       |
| `readQuery(schema)` | The query string, checked against `schema`.                                          |
| `readBody(schema)`  | The body, checked against `schema`: see [Reading the body](#reading-the-body).       |

A function handler's `params` is typed from its route's path, and its group's prefixes: on `/users/:id`, `params.id`
is a `string`, and a name the path doesn't declare doesn't compile. A parameter inside braces (`/users{/:id}`) is
optional. A handler class, which doesn't know its path, gets `Readonly<Record<string, string>>`.

`param(name)` returns the parameter as a string, and answers `400` when it is missing. On a route whose path is known,
`name` must be one of its parameters, so `param('idd')` on `/users/:id` doesn't compile.

## Declare the input

A route declares the input it takes in its options: `params`, `query` and `body`, each a schema. The app checks them
before the handler runs (after the [interceptors](interceptors.md), so they can answer first), and the handler gets what
the schemas returned, typed, as `call.input`. A schema is either:

- a [Standard Schema](https://standardschema.dev), which Zod, Valibot, ArkType and others implement, so you bring the
  validation library you like and kiota depends on none;
- or a function, sync or async, that takes the value and returns it typed, throwing when it is invalid.

The `params` schema gets the path parameters as strings, such as `{ id: '7' }`. The `query` schema gets an object with a
string for each key given once, and an array of strings for a key given more than once, so a list that may have one
entry should accept both. A value a schema refuses answers `400` with Problem Details whose `errors` name what was
wrong, with each message and path, so a handler never sees a bad id, page or body:

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine()).post(
  '/users/:id/posts',
  ({ input, headers }) => {
    const { id } = input.params; // a number
    const { page } = input.query; // a number, 1 by default
    const post = input.body; // { title: string }
    return reply(201, {
      id,
      page,
      title: post.title,
      lang: headers.get('accept-language'),
    });
  },
  {
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
    body: z.object({ title: z.string().min(1) }),
  },
);

const client = await testClient(app);
try {
  const created = await client.post('/users/7/posts?page=2', {
    json: { title: 'Hello' },
    headers: { 'accept-language': 'sw' },
  });
  console.log(created.status, await created.json()); // 201 { id: 7, page: 2, title: 'Hello', lang: 'sw' }

  const badId = await client.post('/users/abc/posts', { json: { title: 'x' } });
  console.log(badId.status, await badId.json());
  // 400 { errors: [{ message: 'Invalid input: expected number, received NaN', path: ['id'] }], detail: 'The path parameters are invalid.', ... }

  const badBody = await client.post('/users/7/posts', { json: { title: '' } });
  console.log(badBody.status, await badBody.json());
  // 400 { errors: [{ message: 'Too small: expected string to have >=1 characters', path: ['title'] }], detail: 'The request body is invalid.', ... }
} finally {
  await client.close();
}
```

The checks run in order: path parameters, then the query, then the body, and the first that fails answers. `input` has a
member for each schema the route declares, and nothing else; interceptors, which run before the checks, see it empty,
and so do exception handlers and response hooks, which get the call the request started with. `params` stays the
strings, whatever the `params` schema returns.

Declared schemas are also what tools such as an OpenAPI generator read, through
[`app.routes()`](routing.md#describe-routes), so the documentation and the validation can't drift apart.

A function schema works without any library. Whatever it throws becomes the `400`, except an `HttpError`, which is sent
as is:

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
  ({ input }) => ({ saved: input.body.text }),
  { body: parseNote },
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

A handler written for a plain `Call`, such as a `service()` class, fits any route, whatever it declares. To read the
checked input, give its `Call` the input as its third type argument, after the engine and the parameters:

```ts
import { z } from 'zod';
import {
  Application,
  reply,
  service,
  type Call,
  type HttpEngine,
  type Params,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const NewNote = z.object({ text: z.string().min(1) });
interface NewNoteInput {
  readonly body: z.output<typeof NewNote>;
}

class CreateNote {
  handle({ input }: Call<HttpEngine, Params, NewNoteInput>): unknown {
    return reply(201, { text: input.body.text });
  }
}

const engine = new TestEngine();
const app = new Application(engine).post('/notes', service(CreateNote), {
  body: NewNote,
});
app.container.class(CreateNote);
try {
  await app.start();
  console.log((await engine.post('/notes', { body: { text: 'hi' } })).body); // { text: 'hi' }
  console.log((await engine.post('/notes', { body: { text: '' } })).status); // 400
} finally {
  await app.stop();
}
```

`HttpEngine` stands for any engine, as it does when the engine is left out; name yours, such as `ExpressEngine`, to
type `call.request` and `call.response` too.

TypeScript reads the schemas before it types the handler, except when the options hold an inline interceptor whose
parameters aren't typed: then it types the handler first, without them. Give such an interceptor typed parameters
(`(call: Call, next: RequestHandler) => ...`), or define it apart.

## Reading the body

Code that doesn't know its route's schemas, such as a handler class or an interceptor, reads the body itself:
`call.readBody(schema)` reads it, checks it against `schema` (the kinds a route's schemas take), and returns it typed.
An invalid body answers `400` as above, and the code doesn't run past `readBody`. The engine reads the body once per
request, so `readBody` can be called more than once, and alongside a route's `body` schema. `call.readQuery(schema)`
does the same for the query string.

```ts
import { z } from 'zod';
import {
  Application,
  reply,
  service,
  type Call,
  type RequestHandler,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const NewUser = z.object({ name: z.string().min(1), email: z.email() });

class CreateUser implements RequestHandler {
  async handle({ readBody }: Call): Promise<unknown> {
    const user = await readBody(NewUser); // { name: string; email: string }
    return reply(201, { id: 7, ...user });
  }
}

const app = new Application(new ExpressEngine()).post(
  '/users',
  service(CreateUser),
);
app.container.class(CreateUser);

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

Code that only uses these members works on any engine, so a module typed `Module` (for any engine) can serve real
routes, and a unit test hands it a [`testCall`](testing.md) without faking the engine's request. Reach for
`call.request` for what they don't cover, such as cookies or the client's address.

### The raw bytes

`call.rawBody()` resolves to the body's bytes exactly as they arrived (a `Uint8Array`, empty when there is no body),
whether or not the body was read and checked too. A webhook's signature covers those bytes, and not the parsed value,
which can differ in spacing or key order. It rejects with an `ApplicationError` when the engine didn't keep them: see
[Raw request bodies](express.md#raw-request-bodies) for Express, and the [webhook recipe](recipes.md#webhooks).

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
the response is complete, nor on an engine that can't tell (`EngineExchange.signal` is optional; Express and
`TestEngine` have it). In unit tests, `testCall({ signal })` takes the signal to use.

## Details

- The call asks the engine about the request (`readRequest`) the first time `method`, `path`, `params`, `query`,
  `headers` or `param` is read, once per request; a request that reads none costs nothing. An interceptor that passes
  on a changed call (`{ ...call, request }`) copies those values as they are then, and the copy's `readBody`,
  `readQuery` and `param` still read the request the engine received: override them in the copy too to change what
  they read. The route's schemas check what the copy's members read.
