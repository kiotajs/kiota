# Requests

> **Package:** `@kiotajs/core`

A handler receives the request as a `Call`, which reads the method, path, path parameters, query, headers and body the
same way on every engine, and holds the input its route's schemas checked.

## Reading the request

The call has these members for reading the request, in web-standard types:

| Member             | What it is                                                                           |
| ------------------ | ------------------------------------------------------------------------------------ |
| `method`           | The method, in capitals: `'GET'`.                                                    |
| `path`             | The path without the query string: `'/users/7'`.                                     |
| `params`           | The route's path parameters as strings: `{ id: '7' }` for `/users/:id`.              |
| `query`            | The query string as a `URLSearchParams`: `query.get('page')`, `query.getAll('tag')`. |
| `headers`          | The headers as a `Headers`: `headers.get('x-user')`, in any case.                    |
| `client`           | Who sent it: see [The client's address](#the-clients-address).                       |
| `input`            | What the route's schemas checked: see [Declare the input](#declare-the-input).       |
| `readBody(schema)` | The body, checked against `schema`: see [Reading the body](#reading-the-body).       |

A function handler's `params` is typed from its route's path, and its group's prefixes: on `/users/:id`, `params.id` is
a `string`, and a name the path doesn't declare doesn't compile. A handler class doesn't know its path, so it types the
parameters it reads itself, with `Call<{ params: { id: string } }>`; a route that takes it as `service(Handler)` must
then have them, or it doesn't compile. Typed as plain `Call`, it gets `Readonly<Record<string, string>>`, whose values
may be missing.

## Declare the input

A route declares the input it takes in its options: `params`, `query` and `body`, each a schema. The app checks them
before the handler runs (after the [interceptors](interceptors.md), so they can answer first), and the handler gets what
the schemas returned, typed, as `call.input`. A schema is either:

- a [Standard Schema](https://standardschema.dev), which Zod, Valibot, ArkType and others implement, so you bring the
  validation library you like and kiota depends on none;
- or a function, sync or async, that takes the value and returns it typed, throwing a `ValidationError` when it is
  invalid.

The `params` schema gets the path parameters as strings, such as `{ id: '7' }`. The `query` schema gets an object with a
string for each key given once, and an array of strings for a key given more than once; for a list, see [Lists in the
query](#lists-in-the-query). A value a schema refuses answers `400` with Problem Details whose `errors` name what was
wrong, with each message and path (of the first 100 problems, when there are more), so a handler never sees a bad id,
page or body:

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine()).post(
  '/users/:id/posts',
  {
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
    body: z.object({ title: z.string().min(1) }),
  },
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

### Lists in the query

`?tag=a&tag=b` gives a schema `['a', 'b']`, but `?tag=a` gives it `'a'`: nothing in a query string says that `tag` is a
list. Put `toList` before the list's schema, and one value becomes a list of one. A parameter left out stays
`undefined`, so the schema still says whether it is required:

```ts
import { z } from 'zod';
import { Application, toList } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine).get(
  '/posts',
  {
    query: z.object({
      tag: z.preprocess(toList, z.array(z.string()).default([])),
    }),
  }, // string[]
  ({ input }) => input.query.tag,
);
await app.start();
console.log((await engine.get('/posts?tag=a')).body); // ['a']
console.log((await engine.get('/posts?tag=a&tag=b')).body); // ['a', 'b']
console.log((await engine.get('/posts')).body); // []
await app.stop();
```

[OpenAPI](openapi.md) documents it as an array.

### Function schemas

A function schema works without any library. It throws a `ValidationError` to refuse the value, with a message or a list
of `{ message, path }`, which become the `400`'s `errors`. An `HttpError` is sent as is. Any other error is a fault in
the function, and fails the request as one a handler throws does, so its message never reaches the client:

```ts
import { Application, ValidationError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const parseNote = (body: unknown): { text: string } => {
  const text = (body as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string') throw new ValidationError('Expected a text');
  return { text };
};

const app = new Application(new ExpressEngine()).post(
  '/notes',
  { body: parseNote },
  ({ input }) => ({ saved: input.body.text }),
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

### In a handler class

A handler written for a plain `Call`, such as a `service()` class, fits any route, whatever it declares. To read the
checked input, name it in its `Call`, as it names `params`. The class then fits only a route whose schemas return that:

```ts
import { z } from 'zod';
import { Application, reply, service, type Call } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const NewNote = z.object({ text: z.string().min(1) });
type NewNoteCall = Call<{ input: { body: z.output<typeof NewNote> } }>;

class CreateNote {
  handle({ input }: NewNoteCall) {
    return reply(201, { text: input.body.text });
  }
}

const engine = new TestEngine();
const app = new Application(engine).post(
  '/notes',
  { body: NewNote },
  service(CreateNote),
);
app.container.class(CreateNote);
try {
  await app.start();
  console.log((await engine.post('/notes', { body: { text: 'hi' } })).body); // { text: 'hi' }
  console.log((await engine.post('/notes', { body: { text: '' } })).status); // 400
} finally {
  await app.stop();
}
```

Leave the return type to TypeScript, as here, and what the class returns is checked against the route's [response
schemas](responses.md#check-responses-against-their-schemas) too.

TypeScript reads the schemas before it types the handler, except when the options hold an inline interceptor whose
parameters aren't typed: then it types the handler first, without them. Give such an interceptor typed parameters
(`(call: Call, next: Handler) => ...`), or define it apart.

## Reading the body

Code that doesn't know its route's schemas, such as an interceptor, reads the body itself:
`call.readBody(schema)` reads it, checks it against `schema` (the kinds a route's schemas take), and returns it typed.
An invalid body answers `400` as above, and the code doesn't run past `readBody`. The body is read once per
request, so `readBody` can be called more than once, and alongside a route's `body` schema. For the query string,
declare a `query` schema on the route, which [OpenAPI](openapi.md) documents too, or read `call.query` as it is.

```ts
import { z } from 'zod';
import { Application, HttpError, type Interceptor } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const Signed = z.object({ token: z.string().min(1) });

// Works on any route that takes a JSON object, whatever else is in it.
const requireToken: Interceptor = {
  async intercept(call, next) {
    const { token } = await call.readBody(Signed); // { token: string }
    if (token !== 'secret') throw new HttpError(403);
    return next.handle(call);
  },
};

const app = new Application(new ExpressEngine()).post(
  '/users',
  {
    interceptors: [requireToken],
    body: z.object({ name: z.string() }),
  },
  ({ input }) => ({ created: input.body.name }),
);

const client = await testClient(app);
try {
  const created = await client.post('/users', {
    json: { name: 'Ada', token: 'secret' },
  });
  console.log(await created.json()); // { created: 'Ada' }
  const invalid = await client.post('/users', { json: { name: 'Ada' } });
  console.log(invalid.status, await invalid.json());
  // 400 { errors: [{ message: '...', path: ['token'] }], title: 'Bad Request', ... }
} finally {
  await client.close();
}
```

Code that only uses these members works on any engine, and a unit test hands it a [`testCall`](testing.md) without
faking a server's request. For what they don't cover, such as cookies, take [the engine's own
request](handlers.md#the-engines-own-objects).

### What a body can be

The body is read only when a `body` schema or `readBody` first asks for it. So interceptors run first, and one that
answers `401` spares the reading. The application reads it the same way on every engine, and refuses these, with an
`HttpError` that your [exception handlers](errors.md) and response hooks see:

| Status | The body                                                                                                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `415`  | Its `content-type` isn't JSON: `application/json`, `text/json` or a type that ends in `+json`. Or its `charset` isn't UTF-8, or it is compressed (it has a `content-encoding`).                                                        |
| `413`  | It is larger than [the limit](#the-body-limit).                                                                                                                                                                                        |
| `400`  | It is malformed, isn't an object or an array, or has a `__proto__` or `constructor.prototype` key, which could change the prototype of an object it is copied into. Or it couldn't be read, such as when the client went away halfway. |

A request without a body, or with an empty one, gives the schema `undefined`.

To read another type, such as a form, use the parser of your engine's framework: what it makes of the body is what
`readBody` checks (see [Express](express.md#request-bodies) and [Fastify](fastify.md#request-bodies)). Or read
[the bytes](#the-raw-bytes) and parse them, as the recipe for [file uploads](recipes.md#file-uploads) does on any engine.

### The body limit

The application reads up to 1 MiB of a body. The `bodyLimit` option of the application changes that, and the same option
of a route changes it for that route: a number of bytes, or text such as `'10mb'`.

```ts
import { Application } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine, { bodyLimit: '10kb' })
  .post('/notes', ({ readBody }) => readBody((body) => body))
  .post(
    '/imports',
    {
      bodyLimit: '20mb',
    },
    async ({ readRawBody }) => (await readRawBody()).length,
  );
await app.start();
const rawBody = 'x'.repeat(50_000);
const headers = { 'content-type': 'application/json' };
console.log((await engine.post('/notes', { rawBody, headers })).status); // 413
console.log((await engine.post('/imports', { rawBody })).body); // 50000
await app.stop();
```

### The raw bytes

`call.readRawBody()` resolves to the body's bytes exactly as they arrived (a `Uint8Array`, a `Buffer` at run time, empty
when there is no body), of any type, whether or not the body was read and checked too. A webhook's signature covers those
bytes, and not the parsed value, which can differ in spacing or key order: see the [webhook
recipe](recipes.md#webhooks). It rejects with an `ApplicationError` when middleware or a plugin of the engine's
framework read them: see [Express](express.md#request-bodies) and [Fastify](fastify.md#request-bodies).

## The client's address

`call.client` says who sent the request, on any engine:

| Member     | What it is                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `address`  | The IP address: `'203.0.113.7'`. `undefined` over a Unix socket, or when the client left before anything read it.             |
| `protocol` | `'https'` or `'http'`.                                                                                                        |
| `host`     | The host it asked for, with its port if it gave one: `'shop.example.com'`. `undefined` for none, or one that can't be a host. |

Behind a proxy, such as nginx or a load balancer, every connection comes from the proxy, which says who the client is in
the `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` headers. Name the proxies in the application's
`trustProxy` option, and `client` is what they say:

```ts
import { Application } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine, { trustProxy: ['10.0.0.0/8'] }).get(
  '/',
  ({ client }) => client.address,
);

await app.start();
const headers = { 'x-forwarded-for': '203.0.113.7' };
const proxied = { headers, connection: { address: '10.0.0.1' } };
console.log((await engine.get('/', proxied)).body); // 203.0.113.7
const direct = { headers, connection: { address: '198.51.100.1' } };
console.log((await engine.get('/', direct)).body); // 198.51.100.1: not a proxy
await app.stop();
```

To take the list from [the configuration](configuration.md), give a function of the container in its place. It runs once
as the application starts, after the settings are read and checked, and before the start hooks:

```ts
import { z } from 'zod';
import { Application, ConfigKey } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const ProxySettings = new ConfigKey(
  'ProxySettings',
  z.object({
    // Such as TRUSTED_PROXIES=loopback,10.0.0.0/8
    TRUSTED_PROXIES: z
      .string()
      .optional()
      .transform((list) => list?.split(',') ?? []),
  }),
);

const engine = new TestEngine();
const app = new Application(engine, {
  config: { TRUSTED_PROXIES: 'loopback,10.0.0.0/8' },
  trustProxy: (container) => container.get(ProxySettings).TRUSTED_PROXIES,
})
  .config(ProxySettings)
  .get('/', ({ client }) => client.address);

await app.start();
const headers = { 'x-forwarded-for': '203.0.113.7' };
const connection = { address: '10.0.0.1' };
console.log((await engine.get('/', { headers, connection })).body); // 203.0.113.7
await app.stop();
```

- The list takes addresses, subnets, and the names `'loopback'`, `'linklocal'` (`169.254.0.0/16`, `fe80::/10`) and
  `'uniquelocal'` (the private networks: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`). For a proxy in
  front of another, name both.
- Anybody else's headers are ignored, so a client that reaches the app directly can't choose its address. There is no way
  to trust every proxy, or a number of them, since a client could then add an entry of its own.
- **Have the proxy set all three headers, or remove those it doesn't set.** What it passes on from the client counts as
  its own word. In nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`,
  `proxy_set_header X-Forwarded-Proto $scheme;` and `proxy_set_header X-Forwarded-Host $host;`.
- The client chooses `host`, with or without a proxy: check it against the hosts you serve before you put it in a link
  that somebody else gets, such as one to reset a password.
- The `Forwarded` header isn't read. Express's and Fastify's own trust-proxy settings are apart from this: they change
  what `request.ip` of [the engine's own request](handlers.md#the-engines-own-objects) says.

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
the app ends the request quietly: there is nobody to answer, so it isn't logged as a failure, and
`onResponse` hooks get it as `error` with no `status`. Any other error is handled as usual. The signal never aborts once
the response is complete. In unit tests, `testCall({ signal })` takes the signal to use.

## Details

- `query`, `headers`, `client` and `signal` are made when they are first read, once per request, so a request that reads
  none costs nothing. An interceptor that passes on a changed call (`{ ...call, params }`) copies them as they are then,
  and the copy's `readBody` still reads the request the engine received: override it in the copy too to change what it
  reads. The route's schemas check what the copy's members read.
