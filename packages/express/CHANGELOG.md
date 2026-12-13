# @kiotajs/express

## 0.6.0

### Minor Changes

- [#27](https://github.com/kiotajs/kiota/pull/27) [`5cb041a`](https://github.com/kiotajs/kiota/commit/5cb041a07e4ccec9d9aeb739702b80e513c8e3f8) Thanks [@augusito](https://github.com/augusito)! - The Express app `ExpressEngine` creates when given none no longer sends `X-Powered-By`. This changes a default: to send it again, pass your own app (`new ExpressEngine({ app: express().use(express.json()) })`), which is used as it is, or call `engine.app.enable('x-powered-by')`.

### Patch Changes

- Updated dependencies [[`950884f`](https://github.com/kiotajs/kiota/commit/950884f184fcd9ae8d2870f4aebd7bd4ca40f7a4), [`68f4787`](https://github.com/kiotajs/kiota/commit/68f47872cc1255a7414393a74851288ff6374c23)]:
  - @kiotajs/core@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [[`1876ad6`](https://github.com/kiotajs/kiota/commit/1876ad66f6af4e6fc22b1cddb276096c4975fa7a)]:
  - @kiotajs/core@0.5.0

## 0.4.0

### Minor Changes

- [#22](https://github.com/kiotajs/kiota/pull/22) [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967) Thanks [@augusito](https://github.com/augusito)! - A module sees the app's engine with its own type: `Application`, `ApplicationSetup` and `Module` take the engine as a third type parameter, and `ExpressModule`'s `app.engine` is the `ExpressEngine`, so a module can add Express middleware with `app.engine.app.use(...)` instead of being handed the engine.

  This is a type-only breaking change: an `ExpressModule` now installs only on an app typed with the `ExpressEngine`, as `new Application(new ExpressEngine())` is. Code that types the app as `Application<Request, Response>` needs `Application<Request, Response, ExpressEngine>` to install one.

### Patch Changes

- Updated dependencies [[`91e24c9`](https://github.com/kiotajs/kiota/commit/91e24c90abcb2760a9361fcd6e5c1c246ee3b96a), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967), [`53813a0`](https://github.com/kiotajs/kiota/commit/53813a01357fe5bd77dad82a104cf0b95ff91967)]:
  - @kiotajs/core@0.4.0

## 0.3.0

### Minor Changes

- [#17](https://github.com/kiotajs/kiota/pull/17) [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2) Thanks [@augusito](https://github.com/augusito)! - Shorter types for route helpers that add a group's routes from a file of their own: `RoutesAt<'/admin'>` (`@kiotajs/core`, prefix first, request and response types optional) and `ExpressRoutes<'/admin'>` (`@kiotajs/express`, with Express's types), both for `Routes<Req, Res, '/admin'>`.

### Patch Changes

- Updated dependencies [[`5a3b534`](https://github.com/kiotajs/kiota/commit/5a3b534461bbcc0ae7477ffc95e42ba0d60f9408), [`635c58f`](https://github.com/kiotajs/kiota/commit/635c58f726d971abbffdb242f8d76f54511499c1), [`b1a20f5`](https://github.com/kiotajs/kiota/commit/b1a20f53485ee0111f22992d675ada583f6d21c4), [`bc12f56`](https://github.com/kiotajs/kiota/commit/bc12f56d3284d77ade07a14929d4ed9a69ccb6e2), [`1cd11db`](https://github.com/kiotajs/kiota/commit/1cd11db724a505ba3b19501548c2b8ed4675e065), [`d541fba`](https://github.com/kiotajs/kiota/commit/d541fba27578556c1b1ad0a2633c389b613f81a6)]:
  - @kiotajs/core@0.3.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`b34d98d`](https://github.com/kiotajs/kiota/commit/b34d98db8cd4b8a298e579f7bf006759d8e9fb7f)]:
  - @kiotajs/core@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [[`ee3d3ea`](https://github.com/kiotajs/kiota/commit/ee3d3eacfcf3e8491d8c06f512878cdddddcd677)]:
  - @kiotajs/core@0.2.0

## 0.1.2

### Patch Changes

- Updated dependencies [[`c8b57a7`](https://github.com/kiotajs/kiota/commit/c8b57a7b650ffc3b6758f0336fa8d32497bf53a5)]:
  - @kiotajs/core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`45249f6`](https://github.com/kiotajs/kiota/commit/45249f6dd22b4eeda32d6c478eab1b8691a7f8fe)]:
  - @kiotajs/core@0.1.1

## 0.1.0

### Minor Changes

- [`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed) Thanks [@augusito](https://github.com/augusito)! - First release: the DI container and `Application` in `@kiotajs/core`, `ExpressEngine` in `@kiotajs/express`, and `testClient`, `testCall`, `TestEngine` and `engineChecks` in `@kiotajs/testing`.

### Patch Changes

- Updated dependencies [[`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed)]:
  - @kiotajs/core@0.1.0
