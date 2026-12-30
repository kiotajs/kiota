# OpenAPI

> **Package:** `@kiotajs/openapi`

`@kiotajs/openapi` builds an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1) document from the routes of an app:
their paths, the input schemas they [declare](requests.md#declare-the-input) and the
[documentation](routing.md#describe-routes) in their options. Clients and tools (code generators, API explorers,
contract tests) build against it, and it can't drift from the code, since the same schemas check the requests. The code
that calls the API can take [its types](#a-typed-client) from it.

```sh
npm install @kiotajs/openapi
```

## Serve the document

`openapi(options)` is a module. It builds the document once, as the app starts, from every route added by then, so the
routes added after it are described too, and serves it as JSON at `/openapi.json` (`options.path`; `false` serves
nothing). Install it before a catch-all route, such as `/*path` for a single-page app, which would hide that route.

```ts
import { z } from 'zod';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { openapi, type OpenApiDocument } from '@kiotajs/openapi';
import { testClient } from '@kiotajs/testing';

const Product = z
  .object({ id: z.string(), name: z.string(), price: z.number() })
  .meta({ id: 'Product' });

const app = new Application(new ExpressEngine())
  .install(openapi({ info: { title: 'Store API', version: '1.0.0' } }))
  .group('/products', { docs: { tags: ['products'] } }, (products) => {
    products
      .get(
        '/',
        {
          query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
          responses: { 200: z.array(Product) },
          docs: { summary: 'List products' },
        },
        () => [],
      )
      .get(
        '/:id',
        {
          responses: { 200: Product, 404: { description: 'No such product' } },
          docs: { summary: 'Get a product' },
        },
        ({ params }) => ({ id: params.id, name: 'Tea', price: 3 }),
      )
      .post(
        '/',
        {
          body: Product.omit({ id: true }),
          responses: { 201: Product },
          docs: { summary: 'Add a product' },
        },
        ({ input }) => reply(201, { id: 'p1', ...input.body }),
      );
  });

const client = await testClient(app);
try {
  const response = await client.get('/openapi.json');
  const document = (await response.json()) as OpenApiDocument;
  console.log(Object.keys(document.paths)); // [ '/products', '/products/{id}' ]
  console.log(Object.keys(document.components?.schemas ?? {}));
  // [ 'Product', 'ProblemDetails', 'ValidationProblem' ]
} finally {
  await client.close();
}
```

For a document without a server, such as one written to a file by a build script or checked in a test, call
`buildOpenApi(app.routes(), options)`: it takes the same options and returns the document. The module can also hand
the document it built to `onBuild(document)`, as the app starts; with `path: false` it serves nothing, so `onBuild` is
the only way to read it.

## What the document says

For each route, unless it is `hidden`:

- **The path**, in OpenAPI's syntax: `/users/:id` becomes `/users/{id}`. A `*rest` wildcard becomes `{rest}`, noted as
  matching slashes too. Routes whose paths differ only in a parameter's name, such as `GET /users/:id` and
  `DELETE /users/:userId`, are one path to OpenAPI, so they share the first one's names.
- **Parameters**: every path parameter, typed by the `params` schema when the route declares one (a string otherwise),
  and one query parameter for each property of the `query` schema, required when the schema requires it.
- **The request body**, from the `body` schema, as `application/json`, required unless the schema accepts no body
  (such as Zod's `.optional()`).
- **Responses**, from `responses`: a schema, or `{ description, schema, contentType, headers }`. For how routes are held
  to these, see [Check responses against their schemas](responses.md#check-responses-against-their-schemas). A string is
  documented as `text/plain`, as it is sent, unless `contentType` says otherwise. The description defaults to the status
  text, such as `Not Found`. An error status (`4xx`, `5xx`) without a schema is documented as Problem Details
  (`application/problem+json`), as `HttpError` sends it. A route that declares input also gets the `400` its schemas
  answer with, which lists each problem under `errors`, unless it documents a `400` itself.
- **Security**, from `docs.security`, a route's or its group's: `[{ bearerAuth: [] }]`, each entry a set of schemes that
  together let a request in. `[]` marks a public route under a document or group that requires something, such as a
  login route. Declare the schemes in `document.components.securitySchemes`. It documents only: an interceptor does the
  checking.
- **Everything else** in `docs`: `summary`, `description`, `tags`, `operationId` and `deprecated`. Entries of
  `extensions` whose names start with `x-` are copied onto the operation, and an `openapi` entry is merged into it as
  it is, for what kiota has no option for, such as `callbacks`.

Schemas are converted with [Standard JSON Schema](https://standardschema.dev) (`schema['~standard'].jsonSchema`), which
Zod 4 implements: input schemas as what they accept, response schemas as what they produce. A schema with an id (Zod's
`.meta({ id: 'Product' })`), and every schema it uses that has one, is put in `components.schemas` once and referenced
from each route. Two different schemas with the same id are kept apart, the second as `Product2` (or `ProductInput`,
when the input form differs). An id that isn't a valid component name has its other characters replaced with `_`, and
a schema that refers to itself without an id becomes a component named after its route, such as `PostCategoriesBody`.

## Dates

JSON has no date type: `JSON.stringify` sends a `Date` as an ISO 8601 string, such as `"2026-12-13T09:30:00.000Z"`, and
a client sends one back the same way. So in the schemas of an API, a date is a string, and `z.date()`, which checks for
a `Date` object, can't describe it (it is documented as any value, with a warning). Keep `Date` in your services, and
describe the string at the edge:

- **Responses**: `z.iso.datetime()`. The handler returns the service's `Date`, and it is sent as the string the schema
  describes (`type: string`, `format: date-time`). `z.iso.date()` is the same for a day, such as `2026-12-13`, when the
  handler sends one as a string.
- **Input**: `z.iso.datetime().transform((value) => new Date(value))`. The document shows what the client sends (input
  schemas are converted as what they accept), and `call.input` hands the handler a `Date`.

```ts
import { z } from 'zod';
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { buildOpenApi } from '@kiotajs/openapi';
import { testClient } from '@kiotajs/testing';

interface Order {
  id: string;
  placedAt: Date; // services work with Date
}

const OrderJson = z.object({ id: z.string(), placedAt: z.iso.datetime() });
const Since = z.object({
  since: z.iso.datetime().transform((value) => new Date(value)),
});

const orders: Order[] = [
  { id: 'o1', placedAt: new Date('2026-12-01T10:00:00Z') },
  { id: 'o2', placedAt: new Date('2026-12-12T10:00:00Z') },
];

const app = new Application(new ExpressEngine()).get(
  '/orders',
  { query: Since, responses: { 200: z.array(OrderJson) } },
  ({ input }) => {
    const { since } = input.query; // a Date
    return orders.filter((order) => order.placedAt >= since);
  },
);

const client = await testClient(app);
try {
  const response = await client.get('/orders?since=2026-12-10T00:00:00Z');
  console.log(await response.json()); // [ { id: 'o2', placedAt: '2026-12-12T10:00:00.000Z' } ]
} finally {
  await client.close();
}

const document = buildOpenApi(app.routes(), {
  info: { title: 'Orders', version: '1.0.0' },
});
const operation = document.paths['/orders']?.get as {
  parameters: { name: string; schema: { type: string; format: string } }[];
};
const [since] = operation.parameters;
console.log(since?.name, since?.schema.type, since?.schema.format); // since string date-time
```

`z.iso.datetime()` accepts only UTC times ending in `Z`, which is what `toISOString` produces; pass `{ offset: true }`
to accept offsets such as `+02:00` from clients. To check a response in a test, parse its JSON with the response schema:
the string it holds is what a client gets.

## Problems

The document is never refused as a whole. What can't be described is reported, and left out or documented as any value
(`{}`): a function schema or a schema library without Standard JSON Schema, a Zod type JSON Schema can't express (such
as `z.date()`; see [Dates](#dates)), or an `operationId` used twice. The module logs each
problem as a warning with `app.log`; pass `onWarning` to handle them yourself, such as to fail a test.

`toJsonSchema(schema, io)` converts what Standard JSON Schema doesn't cover: return a JSON Schema, or `undefined` to
leave the schema to the default conversion. It is an option of the module and of `buildOpenApi`.

## Several documents

An app with several APIs, such as an admin API and a store API, installs the module in each API's group,
`group.install(openapi(...))`. The document's route is then the group's: under its prefix, behind its
[interceptors](interceptors.md), such as the admin API's authentication, and describing only the group's routes: in
`/admin`, the document has `/admin` and every path under `/admin/`, but not `/administrators`. The admin document then
shows only to staff, while the store's stays public. `include(route)` picks routes by anything else, such as a tag,
with a `path` of its own for each document.

```ts
import {
  Application,
  HttpError,
  type InterceptorFunction,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { openapi } from '@kiotajs/openapi';
import { testClient } from '@kiotajs/testing';

const requireStaff: InterceptorFunction = (call, next) => {
  if (call.headers.get('authorization') !== 'Bearer staff') {
    throw new HttpError(401);
  }
  return next.handle(call);
};

const app = new Application(new ExpressEngine())
  .group('/admin', (admin) => {
    admin
      .intercept(requireStaff)
      .install(
        openapi({
          info: { title: 'Admin API', version: '1.0.0' },
          document: {
            components: {
              securitySchemes: { staff: { type: 'http', scheme: 'bearer' } },
            },
            security: [{ staff: [] }],
          },
        }),
      )
      .get('/orders', () => []);
  })
  .group('/store', (store) => {
    store
      .install(openapi({ info: { title: 'Store API', version: '1.0.0' } }))
      .get('/products', () => []);
  });

const client = await testClient(app);
const staff = client.with({ headers: { authorization: 'Bearer staff' } });
try {
  console.log((await client.get('/admin/openapi.json')).status); // 401
  console.log((await staff.get('/admin/openapi.json')).status); // 200
  console.log((await client.get('/store/openapi.json')).status); // 200
} finally {
  await client.close();
}
```

`document` is merged over what is generated: top-level fields such as `security` and `tags`; `paths`, path by path and
operation by operation, such as for routes served outside kiota; and `components`, merged with the generated schemas.

## Show the document in a browser

The package serves JSON only, so it adds no UI assets to the app. An API explorer is one more route that loads its
page from a CDN, such as [Swagger UI](https://github.com/swagger-api/swagger-ui):

```ts no-run
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { openapi } from '@kiotajs/openapi';

const page = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>API</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>SwaggerUIBundle({ url: '/openapi.json', dom_id: '#ui' });</script>
  </body>
</html>`;

const app = new Application(new ExpressEngine())
  .install(openapi({ info: { title: 'Store API', version: '1.0.0' } }))
  .get(
    '/docs',
    {
      docs: { hidden: true },
    },
    () => reply(200, page, { 'content-type': 'text/html' }),
  );
```

A [Content Security Policy](recipes.md#security-headers) that blocks other origins needs to allow the CDN on that route.

## A typed client

Code that calls the API, such as a web front end, can take its types from the document, so that a wrong path, a missing
parameter or a value of the wrong type doesn't compile. [`openapi-typescript`](https://openapi-ts.dev) turns the
document into types, and [`openapi-fetch`](https://openapi-ts.dev/openapi-fetch/) is a small client that uses them.

Write the document with a script, which needs no running server:

```ts no-check
// scripts/openapi.ts
import { writeFileSync } from 'node:fs';
import { buildOpenApi } from '@kiotajs/openapi';
import { createApp } from '../src/app.ts';

const document = buildOpenApi(createApp().routes(), {
  info: { title: 'Store API', version: '1.0.0' },
});
writeFileSync('openapi.json', JSON.stringify(document, null, 2));
```

Then make the types from it. `npx` keeps the generator out of the project, where it may ask for another version of
TypeScript than yours:

```sh
node scripts/openapi.ts
npx openapi-typescript@7 openapi.json --output web/src/api.d.ts
```

The client takes its types from there, and `openapi-fetch` is all it installs:

```ts no-check
import createClient from 'openapi-fetch';
import type { paths } from './api.d.ts';

const api = createClient<paths>({ baseUrl: 'https://api.example.com' });

const { data, error } = await api.GET('/products/{id}', {
  params: { path: { id: 'p1' } },
});
if (data !== undefined) {
  console.log(data.price); // a number
} else {
  console.log(error.title); // of the Problem Details, such as 'Not Found'
}
```

- Only what a route declares in its [`responses`](responses.md#check-responses-against-their-schemas) has a type here.
- Commit `openapi.json` and the types, and have CI make them again: `git diff --exit-code` then fails when somebody
  changed the API and not the client's types.
