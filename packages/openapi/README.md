# @kiotajs/openapi

An [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1) document for a [kiota](https://github.com/kiotajs/kiota)
application, built from the schemas and documentation in its routes' options:

- `openapi(options)` is a module that builds the document as the app starts and serves it, at `/openapi.json` by
  default.
- `buildOpenApi(app.routes(), options)` returns the document, for a build script or a test.

Schemas are converted with [Standard JSON Schema](https://standardschema.dev), which Zod 4 implements, so the package
depends on no schema library.

```sh
npm install @kiotajs/openapi
```

See [OpenAPI](https://github.com/kiotajs/kiota/blob/main/docs/openapi.md).

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
