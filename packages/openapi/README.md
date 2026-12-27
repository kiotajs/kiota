<a href="https://kiotajs.github.io/kiota/"><img src="https://raw.githubusercontent.com/kiotajs/kiota/main/website/public/logo.svg" width="96" alt="An egg in a nest, the kiota logo"></a>

# @kiotajs/openapi

An [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1) document for a [kiota](https://github.com/kiotajs/kiota)
application, built from the schemas and documentation in its routes' options:

- `openapi(options)` is a module that builds the document as the app starts and serves it, at `/openapi.json` by
  default.
- `buildOpenApi(app.routes(), options)` returns the document, for a build script or a test.

Schemas are converted with [Standard JSON Schema](https://standardschema.dev), which Zod 4 implements, so the package
depends on no schema library.

```sh
npm install @kiotajs/core @kiotajs/openapi
```

## Example

```ts
import { z } from 'zod';
import { Application } from '@kiotajs/core';
import { buildOpenApi, openapi } from '@kiotajs/openapi';
import { TestEngine } from '@kiotajs/testing';

const Product = z
  .object({ id: z.string(), name: z.string() })
  .meta({ id: 'Product' });

const app = new Application(new TestEngine())
  .install(openapi({ info: { title: 'Store API', version: '1.0.0' } }))
  .get(
    '/products/:id',
    {
      responses: { 200: Product, 404: { description: 'No such product' } },
      docs: { summary: 'Get a product' },
    },
    ({ params }) => ({ id: params.id, name: 'Tea' }),
  );

const document = buildOpenApi(app.routes(), {
  info: { title: 'Store API', version: '1.0.0' },
});
console.log(Object.keys(document.paths)); // [ '/products/{id}' ]: /openapi.json itself is hidden
```

See [OpenAPI](https://kiotajs.github.io/kiota/openapi) in the documentation.

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
