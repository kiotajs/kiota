# Disposal

> **Package:** `@kiotajs/core`

Disposal closes what the container created. `container.dispose()` closes the singletons and `scope.dispose()` the
scope's scoped instances, newest first. For each instance it calls, in order of preference:

1. the registration's `dispose` hook,
2. else `instance[Symbol.asyncDispose]()`,
3. else `instance[Symbol.dispose]()`.

Instances with none of these are left alone. Transients are never disposed, because the container doesn't keep them;
whoever asked for one closes it.

```ts
import { Container } from '@kiotajs/core';

const closed: string[] = [];

class Pool implements AsyncDisposable {
  async [Symbol.asyncDispose](): Promise<void> {
    closed.push('pool');
  }
}

class Cache implements Disposable {
  [Symbol.dispose](): void {
    closed.push('cache');
  }
}

class Server {
  stop(): void {
    closed.push('server');
  }
}

const container = new Container()
  .class(Pool)
  .class(Cache)
  .factory(
    Server,
    (r) => {
      r.get(Pool);
      r.get(Cache);
      return new Server();
    },
    {
      dispose: (server) => {
        server.stop();
      },
    },
  );

container.get(Server); // builds Pool, then Cache, then Server
await container.dispose();
console.log(closed); // ['server', 'cache', 'pool']: newest first, so the server closes before what it uses
```

## Order

Instances are disposed newest first: the reverse of the order they were created. A factory resolves its dependencies
before it returns, so they are created first and closed last. A service therefore closes before what its factory
resolved, directly or through a transient, and nothing it uses is closed while it is still open.

A lazy getter is the exception: the dependency is created when the getter first runs, after the service that uses it,
so it closes first. If that order matters, resolve the dependency in the factory instead.

```ts
import { Container } from '@kiotajs/core';

const closed: string[] = [];

class Database {
  [Symbol.dispose](): void {
    closed.push('database');
  }
}

class Repository {
  // Connects on first use, not when the repository is built.
  readonly #db: () => Database;
  constructor(db: () => Database) {
    this.#db = db;
  }
  find(): Database {
    return this.#db();
  }
  [Symbol.dispose](): void {
    closed.push('repository');
  }
}

const container = new Container()
  .class(Database)
  .factory(Repository, (r) => new Repository(() => r.get(Database)));

container.get(Repository).find(); // the database is created now, after the repository
await container.dispose();
console.log(closed); // ['database', 'repository']: the newer database closes first
```

`container.dispose()` first disposes every scope that is still open, newest first, then the singletons. Scoped
services therefore close before the singletons they use.

## Who owns what

Each object is disposed once, by the registration that first created it, unless a factory returns it again (the last
point):

- **Values are never disposed**, even when a factory returns one. The code that created the value owns it.
- **Aliases share** their target's instance, so it is disposed once.
- **A factory that returns another service's instance** doesn't own it. Only the registration that built it disposes
  it, so a scoped factory's `dispose` hook never runs for a singleton it returns.
- **Async instances** are disposed once their promise settles: the resolved value, if it fulfilled.
- **An object a factory returns again once its disposal has started** is new to the container, and is disposed again: a
  pool that hands the same connection to one scope after another gets it back from each. Register an object that scopes
  share, and must not close, as a value or a singleton.

```ts
import { Container, Token } from '@kiotajs/core';

const events: string[] = [];
const external = {
  [Symbol.dispose]: () => {
    events.push('external');
  },
};
const Shared = new Token<typeof external>('Shared');
const Wrapped = new Token<typeof external>('Wrapped');

const container = new Container()
  .value(Shared, external) // a value: never disposed
  .factory(Wrapped, (r) => r.get(Shared)); // returns the value: still not disposed

container.get(Wrapped);
await container.dispose();
console.log(events); // []: the container didn't create it, so it doesn't close it
```

## Errors during disposal

Disposal keeps going when an instance fails to close, so one broken service doesn't leave the rest open. Afterwards it
rethrows the error, or an `AggregateError` holding all of them:

```ts
import { Container } from '@kiotajs/core';

class Flaky {
  [Symbol.dispose](): void {
    throw new Error('flaky failed to close');
  }
}
class Fine {
  closed = false;
  [Symbol.dispose](): void {
    this.closed = true;
  }
}

const container = new Container().class(Fine).class(Flaky);

const fine = container.get(Fine);
container.get(Flaky);

try {
  await container.dispose();
} catch (error) {
  console.log((error as Error).message); // 'flaky failed to close'
}
console.log(fine.closed); // true: disposal went on after the failure
```

## Disposing twice, and using after disposal

`dispose()` is idempotent: a second call waits for the first and returns. A disposed container or scope throws
`DisposedError` from `get`, `getOptional`, `getAll`, `has`, any registration, `createScope`, `build` and `observe`.

`Container` and `Scope` implement `AsyncDisposable`, so `await using scope = container.createScope()` disposes them at
the end of a block. Node.js has `await using` from version 24; Node.js 22 can't parse it, so on 22 dispose in a
`finally`, as this example does, or compile with a TypeScript `target` below `ESNext`, which rewrites `await using` as
that `finally`.

```ts
import { Container, DisposedError } from '@kiotajs/core';

class Job {}

const container = new Container().class(Job, { lifetime: 'scoped' });

const scope = container.createScope();
try {
  scope.get(Job);
} finally {
  await scope.dispose();
}

try {
  scope.get(Job);
} catch (error) {
  console.log(error instanceof DisposedError); // true
}
await container.dispose();
```

## Don't wait on disposal inside a dispose hook

A dispose hook must not await its own scope's `dispose()`, nor the container's once the container is disposing: each
would wait for the other, and disposal would never finish. To shut the app down when a job ends, do it outside the
hook, after the scope's disposal has finished.

Likewise, a factory must not dispose the scope it is building in. If it does, the `get` that ran it throws
`DisposedError`, and the instance it built is never disposed.
