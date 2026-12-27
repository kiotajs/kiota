<a href="https://kiotajs.github.io/kiota/"><img src="https://raw.githubusercontent.com/kiotajs/kiota/main/website/public/logo.svg" width="96" alt="An egg in a nest, the kiota logo"></a>

# @kiotajs/testing

Test tools for [kiota](https://github.com/kiotajs/kiota) applications and engines:

- `testClient(app)` starts an application on a free local port and sends it requests.
- `testCall()` makes a call to test one handler or interceptor without a server.
- `TestEngine` is an in-memory engine.
- `engineChecks()`, in `@kiotajs/testing/engine`, checks that an `HttpEngine` behaves as applications expect.

```sh
npm install --save-dev @kiotajs/testing
```

See [Testing](https://kiotajs.github.io/kiota/testing) and [Checking an
engine](https://kiotajs.github.io/kiota/engines#checking-an-engine).

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
