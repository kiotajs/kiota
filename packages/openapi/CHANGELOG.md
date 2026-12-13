# @kiotajs/openapi

## 0.6.0

### Patch Changes

- Updated dependencies [[`950884f`](https://github.com/kiotajs/kiota/commit/950884f184fcd9ae8d2870f4aebd7bd4ca40f7a4), [`68f4787`](https://github.com/kiotajs/kiota/commit/68f47872cc1255a7414393a74851288ff6374c23)]:
  - @kiotajs/core@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [[`1876ad6`](https://github.com/kiotajs/kiota/commit/1876ad66f6af4e6fc22b1cddb276096c4975fa7a)]:
  - @kiotajs/core@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [[`91e24c9`](https://github.com/kiotajs/kiota/commit/91e24c90abcb2760a9361fcd6e5c1c246ee3b96a), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967)]:
  - @kiotajs/core@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408), [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1), [`b1a20f5`](https://github.com/kiotajs/kiota/commit/b1a20f53485ee0111f22992d675ada583f6d21c4), [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2), [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065), [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6)]:
  - @kiotajs/core@0.3.0

## 0.2.1

### Patch Changes

- [#14](https://github.com/kiotajs/kiota/pull/14) [`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f) Thanks [@augusito](https://github.com/augusito)! - `openapi()` takes `intercept`, interceptors for the document's route only, so a document such as an admin API's can
  sit behind authentication. `prefix: '/admin'` (on `openapi()` and `buildOpenApi`) describes only the routes under a
  path prefix, as a shorthand for `include`.
- Updated dependencies [[`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f)]:
  - @kiotajs/core@0.2.1

## 0.2.0

### Minor Changes

- [#11](https://github.com/kiotajs/kiota/pull/11) [`a72a619`](https://github.com/kiotajs/kiota/commit/a72a619fe1032e19b1b7f8fa138290087856f04f) Thanks [@augusito](https://github.com/augusito)! - New package: `@kiotajs/openapi` builds an OpenAPI 3.1 document from an app's routes, their declared `body`, `query` and `params` schemas and their documentation (`summary`, `tags`, `responses`...), converting schemas with Standard JSON Schema (Zod 4 implements it). `openapi(options)` is a module that builds the document as the app starts and serves it at `/openapi.json`; `buildOpenApi(app.routes(), options)` returns it.

### Patch Changes

- Updated dependencies [[`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677)]:
  - @kiotajs/core@0.2.0
