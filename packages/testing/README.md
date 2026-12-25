# @kiotajs/testing

Test tools for [kiota](https://github.com/kiotajs/kiota) applications and engines:

- `testClient(app)` starts an application on a free local port and sends it requests.
- `testCall()` makes a call to test one handler or interceptor without a server.
- `TestEngine` is an in-memory engine.
- `engineChecks()`, in `@kiotajs/testing/engine`, checks that an `HttpEngine` behaves as applications expect.

```sh
npm install --save-dev @kiotajs/testing
```

See [Testing](https://github.com/kiotajs/kiota/blob/main/docs/testing.md) and [Checking an
engine](https://github.com/kiotajs/kiota/blob/main/docs/engines.md#checking-an-engine).

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
