# Container API

> **Package:** `@kiotajs/core`

## `new Container(options?)`

| Option       | Type             | Default   | Description                                                                                   |
| ------------ | ---------------- | --------- | --------------------------------------------------------------------------------------------- |
| `onConflict` | `ConflictPolicy` | `'error'` | What a second registration for a key does. See [Conflict policy](testing.md#conflict-policy). |

## `Container`

| Member                            | Returns          | Description                                                                           |
| --------------------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| `value(key, value, options?)`     | `this`           | Register an existing value. `options.multi` adds to a list.                           |
| `factory(key, factory, options?)` | `this`           | Register a factory. Options: `lifetime` (`singleton` by default), `dispose`, `multi`. |
| `class(ctor, options?)`           | `this`           | Register a no-argument class under itself.                                            |
| `class(key, ctor, options?)`      | `this`           | Register a no-argument class under another key.                                       |
| `alias(key, target)`              | `this`           | Make `key` resolve to `target`.                                                       |
| `get(key)`                        | `T`              | Resolve a service, or throw.                                                          |
| `getOptional(key)`                | `T \| undefined` | Resolve a service, or `undefined` when it isn't registered.                           |
| `getAll(key)`                     | `T[]`            | Resolve every multi registration for a key.                                           |
| `has(key)`                        | `boolean`        | Whether a key is registered, following aliases.                                       |
| `createScope()`                   | `Scope`          | Start a scope.                                                                        |
| `withScope(work)`                 | `Promise<T>`     | Start a scope, run `work(scope)`, then dispose the scope, even if `work` throws.      |
| `validate(options?)`              | `Promise<void>`  | Build every singleton and follow every alias; throw `ValidationError`.                |
| `observe(observer)`               | `() => void`     | Report creation and disposal; returns a function that stops it.                       |
| `dispose()`                       | `Promise<void>`  | Dispose open scopes, then singletons. Idempotent.                                     |
| `[Symbol.asyncDispose]()`         | `Promise<void>`  | Same as `dispose()`, for `await using`.                                               |

## `Scope`

| Member                                | Returns         | Description                                             |
| ------------------------------------- | --------------- | ------------------------------------------------------- |
| `value(key, value)`                   | `this`          | Register a value only this scope sees.                  |
| `get`, `getOptional`, `getAll`, `has` | as above        | Resolve, seeing the scope's values and scoped services. |
| `dispose()`                           | `Promise<void>` | Dispose the scope's scoped instances. Idempotent.       |
| `[Symbol.asyncDispose]()`             | `Promise<void>` | Same as `dispose()`, for `await using`.                 |

## Types

| Type                     | Description                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- |
| `Key<T>`                 | `Token<T> \| AbstractConstructor<T> \| string \| symbol`                          |
| `Token<T>`               | A typed key. `new Token<T>(description)`.                                         |
| `Constructor<T>`         | A concrete class with a no-argument constructor, as `class` takes.                |
| `AbstractConstructor<T>` | Any class, abstract or with constructor arguments, as a key.                      |
| `Lifetime`               | `'transient' \| 'singleton' \| 'scoped'`                                          |
| `Factory<T>`             | `(resolver: Resolver) => T`                                                       |
| `Resolver`               | What a factory receives: `get`, `getOptional`, `getAll`, `has`.                   |
| `Disposer<T>`            | `(instance: T) => unknown`, a dispose hook.                                       |
| `ValueOptions`           | `{ multi?: boolean }`                                                             |
| `RegistrationOptions<T>` | `ValueOptions` plus `lifetime`, and `dispose` for singletons and scoped services. |
| `ConflictPolicy`         | `'error' \| 'keep-first'`                                                         |
| `ContainerOptions`       | `{ onConflict?: ConflictPolicy }`                                                 |
| `ContainerEvent`         | `{ status, phase, key, lifetime }`, plus `ms` and `error?` on `'end'`.            |
| `ContainerObserver`      | `(event: ContainerEvent) => void`                                                 |
| `RegistrationSites`      | `ReadonlyMap<Key, string>`: where each key named in an error was registered.      |
| `ValidateOptions`        | `{ scopeValues?: Iterable<Key> }`: keys scopes provide, for `validate`.           |
| `ValidationFailure`      | `{ key, error }`, one entry of `ValidationError.failures`.                        |

The application's API is in [Application API](../reference.md).
