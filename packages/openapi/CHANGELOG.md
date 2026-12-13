# @kiotajs/openapi

## 0.2.0

### Minor Changes

- [#11](https://github.com/kiotajs/kiota/pull/11) [`a72a619`](https://github.com/kiotajs/kiota/commit/a72a619fe1032e19b1b7f8fa138290087856f04f) Thanks [@augusito](https://github.com/augusito)! - New package: `@kiotajs/openapi` builds an OpenAPI 3.1 document from an app's routes, their declared `body`, `query` and `params` schemas and their documentation (`summary`, `tags`, `responses`...), converting schemas with Standard JSON Schema (Zod 4 implements it). `openapi(options)` is a module that builds the document as the app starts and serves it at `/openapi.json`; `buildOpenApi(app.routes(), options)` returns it.

### Patch Changes

- Updated dependencies [[`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677)]:
  - @kiotajs/core@0.2.0
