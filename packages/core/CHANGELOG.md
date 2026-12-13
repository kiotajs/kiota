# @kiotajs/core

## 0.1.1

### Patch Changes

- [#4](https://github.com/kiotajs/kiota/pull/4) [`45249f6`](https://github.com/kiotajs/kiota/commit/45249f6dd22b4eeda32d6c478eab1b8691a7f8fe) Thanks [@augusito](https://github.com/augusito)! - A configuration value that contains itself now fails with a `ConfigError` naming where, from `readConfig`, `app.config` and `mergeConfig`, instead of a `RangeError` (maximum call stack size exceeded).

## 0.1.0

### Minor Changes

- [`8a00c27`](https://github.com/kiotajs/kiota/commit/8a00c279f2106f96371471b3edf36d1ce18651ed) Thanks [@augusito](https://github.com/augusito)! - First release: the DI container and `Application` in `@kiotajs/core`, `ExpressEngine` in `@kiotajs/express`, and `testClient`, `testCall`, `TestEngine` and `engineChecks` in `@kiotajs/testing`.
