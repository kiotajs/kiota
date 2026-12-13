# OpenAPI

`@kiotajs/openapi` builds an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1) document from the routes of an app:
their paths, the input schemas they [declare](requests.md#declare-the-input-in-the-route-options) and the
[documentation](routing.md#describe-routes) in their options. Clients and tools (code generators, API explorers, contract
tests) build against it, and it can't drift from the code, since the same schemas check the requests.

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
  .group('/products', { tags: ['products'] }, (products) => {
    products
      .get('/', () => [], {
        summary: 'List products',
        query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
        responses: { 200: z.array(Product) },
      })
      .get('/:id', ({ params }) => ({ id: params.id, name: 'Tea', price: 3 }), {
        summary: 'Get a product',
        responses: { 200: Product, 404: { description: 'No such product' } },
      })
      .post(
        '/',
        async ({ receive }) => reply(201, { id: 'p1', ...(await receive()) }),
        {
          summary: 'Add a product',
          body: Product.omit({ id: true }),
          responses: { 201: Product },
        },
      );
  });

await using client = await testClient(app);

const response = await client.get('/openapi.json');
const document = (await response.json()) as OpenApiDocument;
console.log(Object.keys(document.paths)); // [ '/products', '/products/{id}' ]
console.log(Object.keys(document.components?.schemas ?? {}));
// [ 'Product', 'ProblemDetails', 'ValidationProblem' ]
```

For a document without a server, such as one written to a file by a build script or checked in a test, call
`buildOpenApi(app.routes(), options)`: it takes the same options and returns the document.

## What the document says

For each route, unless it is `hidden`:

- **The path**, in OpenAPI's syntax: `/users/:id` becomes `/users/{id}`. A `*rest` wildcard becomes `{rest}`, noted as
  matching slashes too. A path with optional parts, such as `/users{/:id}`, becomes one path for each way to read it
  (`/users/{id}` and `/users`); an `operationId` gets a number from the second on.
- **Parameters**: every path parameter, typed by the `params` schema when the route declares one (a string otherwise),
  and one query parameter for each property of the `query` schema, required when the schema requires it.
- **The request body**, from the `body` schema, as `application/json`, required unless the schema accepts no body
  (such as Zod's `.optional()`).
- **Responses**, from `responses`: a schema, or `{ description, schema, contentType, headers }`. To check that routes
  send what these say, see [Check responses against their schemas](responses.md#check-responses-against-their-schemas). The description
  defaults to the status text, such as `Not Found`. An error status (`4xx`, `5xx`) without a schema is documented as
  Problem Details (`application/problem+json`), as `HttpError` sends it. A route that declares input also gets the
  `400` its schemas answer with, which lists each problem under `errors`, unless it documents a `400` itself.
- **Everything else** in its options: `summary`, `description`, `tags`, `operationId` and `deprecated`. Entries of
  `extensions` whose names start with `x-` are copied onto the operation, and an `openapi` entry is merged into it as
  it is, for what kiota has no option for, such as `security`.

Schemas are converted with [Standard JSON Schema](https://standardschema.dev) (`schema['~standard'].jsonSchema`), which
Zod 4 implements: input schemas as what they accept, response schemas as what they produce. A schema with an id (Zod's
`.meta({ id: 'Product' })`), and every schema it uses that has one, is put in `components.schemas` once and referenced
from each route. Two different schemas with the same id are kept apart, the second as `Product2` (or `ProductInput`,
when the input form differs). An id that isn't a valid component name has its other characters replaced with `_`, and
a schema that refers to itself without an id becomes a component named after its route, such as `PostCategoriesBody`.

## Problems

The document is never refused as a whole. What can't be described is reported, and left out or documented as any
value (`{}`): a function schema or a schema library without Standard JSON Schema, a Zod type JSON Schema can't express
(such as `z.date()`), a path OpenAPI can't express, or an `operationId` used twice. The module logs each problem as a
warning with `app.log`; pass `onWarning` to handle them yourself, such as to fail a test.

`toJsonSchema(schema, io)` converts what Standard JSON Schema doesn't cover: return a JSON Schema, or `undefined` to
leave the schema to the default conversion.

## Several documents

An app with several APIs, such as an admin API and a store API, installs the module once for each, with `include` to
pick its routes and a `path` of its own:

```ts no-run
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { openapi } from '@kiotajs/openapi';

const app = new Application(new ExpressEngine())
  .install(
    openapi({
      info: { title: 'Admin API', version: '1.0.0' },
      path: '/admin/openapi.json',
      include: (route) => route.path.startsWith('/admin'),
      document: {
        components: {
          securitySchemes: { staff: { type: 'http', scheme: 'bearer' } },
        },
        security: [{ staff: [] }],
      },
    }),
  )
  .install(
    openapi({
      info: { title: 'Store API', version: '1.0.0' },
      path: '/store/openapi.json',
      include: (route) => route.path.startsWith('/store'),
    }),
  );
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
  .get('/docs', () => reply(200, page, { 'content-type': 'text/html' }), {
    hidden: true,
  });
```

A [Content Security Policy](recipes.md#security-headers) that blocks other origins needs to allow the CDN on that route.
