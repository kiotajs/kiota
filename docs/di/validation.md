# Validation and errors

> **Package:** `@kiotajs/core`

Wiring mistakes, such as a missing registration, a cycle or a broken factory, are best found before the first request.
This page covers `build()`, which finds them at startup, `observe()`, which reports what the container builds and
disposes, and the errors the container throws.

## Validation at startup

`await container.build()` checks the whole container before you serve anything. It builds every singleton (async
ones together, waiting for them all) and follows every alias, then throws a single `ContainerBuildError` that lists every failure. Without it,
a typo in one registration only surfaces when the first request needs that service.

```ts
import { Container, Token, ContainerBuildError } from '@kiotajs/core';

const DatabaseUrl = new Token<string>('DatabaseUrl');
class Database {
  constructor(readonly url: string) {}
}
const MainDatabase = new Token<Database>('MainDatabase');
const Mailer = new Token<unknown>('Mailer');
const Smtp = new Token<unknown>('Smtp');
class Cache {
  constructor() {
    throw new Error('REDIS_URL is not set');
  }
}

const container = new Container()
  .factory(Database, (r) => new Database(r.get(DatabaseUrl))) // DatabaseUrl was never registered
  .class(Cache)
  .alias(MainDatabase, Database)
  .alias(Mailer, Smtp); // points at nothing

try {
  await container.build();
} catch (error) {
  if (!(error instanceof ContainerBuildError)) throw error;
  console.log(error.message);
  // 3 registrations failed to build:
  //   - Database: No service is registered for Token(DatabaseUrl) (while resolving Database). If ...
  //       Database: registered at …
  //   - Cache: Could not create Cache: REDIS_URL is not set
  //       Cache: registered at …
  //   - Token(Mailer): No service is registered for Token(Smtp) (while resolving Token(Mailer)).
  //       Token(Mailer): registered at …
  for (const { key, error: cause } of error.failures) {
    console.log(key, cause);
  }
}
```

What it does and doesn't do:

- Each broken service is reported once, under the first registration that needs it, in the order they were registered.
- Aliases are followed, not built through: an alias passes as long as its chain ends at a registration. `MainDatabase`
  above passes, since `Database` is registered; `Database` itself is what fails.
- Scoped and transient services aren't built by default: that needs a scope, and makes throwaway instances. Pass
  `scoped: true` to build each scoped service too (see below). Transient services are never built; resolve one
  yourself to check it, for example in a test. A class registered with its dependencies, `class(X, [A, B])`, is still
  checked without building: each key it names must be registered (or one of `scopeValues`).
- The singletons it builds stay cached, as if you had resolved them, and are disposed with the container.
- It throws `DisposedError` if the container is, or becomes, disposed while it runs.
- An alias to a key that only scopes provide, with `scope.value`, points at nothing as far as the container knows. Name
  such keys in `scopeValues`, and an alias whose chain ends at one counts as resolving:

  ```ts
  import { Container, Token } from '@kiotajs/core';

  interface Request {
    readonly id: string;
  }
  const RequestToken = new Token<Request>('Request');

  const CurrentRequest = new Token<Request>('CurrentRequest');

  const container = new Container().alias(CurrentRequest, RequestToken);

  await container.build({ scopeValues: [RequestToken] }); // passes

  const scope = container.createScope().value(RequestToken, { id: 'r1' });
  try {
    console.log(scope.get(CurrentRequest).id); // r1
  } finally {
    await scope.dispose();
  }
  ```

### Checking scoped services

With `scoped: true`, `build` also builds each scoped service once, after the singletons, in a throwaway scope that
it disposes right after. Each key in `scopeValues` gets a stand-in there, since no real request exists yet. A service
whose factory only stores the stand-in, or passes it on, is checked like any other; one that uses it while it is built,
by reading a property, can only be built by a real scope, so it is skipped rather than reported. A key a scoped service
needs that is neither registered nor in `scopeValues` is reported as missing:

```ts
import { Container, Token, ContainerBuildError } from '@kiotajs/core';

interface Request {
  readonly userId: string;
}
const RequestToken = new Token<Request>('Request');
const Db = new Token<unknown>('Db');
const UserId = new Token<string>('UserId');

class Orders {
  constructor(
    private readonly request: Request,
    readonly db: unknown,
  ) {}
}

const container = new Container()
  .factory(Orders, (r) => new Orders(r.get(RequestToken), r.get(Db)), {
    lifetime: 'scoped',
  })
  // Reads the request as it is built: skipped.
  .factory(UserId, (r) => r.get(RequestToken).userId, { lifetime: 'scoped' });

try {
  await container.build({ scoped: true, scopeValues: [RequestToken] });
} catch (error) {
  if (!(error instanceof ContainerBuildError)) throw error;
  console.log(error.message.split('\n')[1]);
  // - Orders: No service is registered for Token(Db) (while resolving Orders).
}
```

Building a scoped service runs its factory, and disposing the throwaway scope runs its dispose hook, so turn this on
when those are cheap and free of side effects, as constructors that only store their dependencies are. A dispose hook
that fails is reported too.

## Observing creation and disposal

`container.observe(observer)` calls `observer` as each service is created by a factory (in the container or any of its
scopes) and as disposal closes one. Each event is reported twice, with `status: 'begin'` and then `status: 'end'`; the
end event says how long it took in milliseconds, and carries `error` if it failed. It returns a function that stops
observing.

Use it to log where startup time goes:

```ts
import { Container, Token, type ContainerEvent, type Key } from '@kiotajs/core';

// String(SomeClass) prints its source, so name classes by their name.
const nameOf = (key: Key): string =>
  typeof key === 'function' ? key.name : String(key);

const Slow = new Token<Promise<string>>('Slow');
const Fast = new Token<string>('Fast');

const container = new Container()
  .factory(
    Slow,
    () => new Promise((resolve) => setTimeout(() => resolve('ready'), 20)),
  )
  .factory(Fast, () => 'ok');

const timings: string[] = [];
const stop = container.observe((event: ContainerEvent) => {
  if (event.status !== 'end' || event.phase !== 'create') return;
  timings.push(`${nameOf(event.key)} took ${event.ms.toFixed(0)}ms`);
});

await container.build();
stop();
console.log(timings); // ['Token(Slow) took 20ms', 'Token(Fast) took 0ms'] (roughly)
```

An async factory's creation ends when its promise settles, so the time includes the wait.

Or to find which service a hanging shutdown is stuck on, by tracking disposals that began and haven't ended:

```ts
import { Container, type Key } from '@kiotajs/core';

const nameOf = (key: Key): string =>
  typeof key === 'function' ? key.name : String(key);

class Worker implements AsyncDisposable {
  async [Symbol.asyncDispose](): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const container = new Container().class(Worker);
container.get(Worker);

const closing = new Set<Key>();
container.observe((event) => {
  if (event.phase !== 'dispose') return;
  if (event.status === 'begin') closing.add(event.key);
  else closing.delete(event.key);
});

const shutdown = container.dispose();
// In a real app this would be several seconds; the worker here takes 50ms.
const watchdog = setTimeout(() => {
  console.log('still closing:', [...closing].map(nameOf)); // still closing: ['Worker']
}, 10);
await shutdown;
clearTimeout(watchdog);
```

Notes:

- Values are not reported: no factory builds them.
- Transients are reported when created; they are never disposed by the container.
- An observer that throws is ignored, so logging can't break resolution.

## Errors

Every error the container throws extends `ContainerError`, so one `instanceof` check tells container problems apart
from your own. Each subclass carries the details as properties as well as in the message, and every one has `sites`:
where each key it names was registered with the container (see [below](#messages-say-where-each-service-was-registered)).

| Error                     | Thrown when                                                              | Properties     |
| ------------------------- | ------------------------------------------------------------------------ | -------------- |
| `NotRegisteredError`      | `get` asks for a key nobody registered                                   | `key`          |
| `CircularDependencyError` | Services depend on each other in a loop, directly or through aliases     | `path`         |
| `ScopeError`              | A scoped service is resolved from the root container or from a singleton | `key`          |
| `ServiceNotCreatedError`  | A factory throws or its promise rejects                                  | `key`, `cause` |
| `RegistrationError`       | A registration is invalid (see below)                                    |                |
| `ContainerBuildError`     | `build()` found failures                                                 | `failures`     |
| `DisposedError`           | A disposed container or scope is used                                    |                |

`RegistrationError` covers mistakes in the wiring itself:

- a duplicate key registered without `{ override: true }`;
- `{ override: true }` once the container has resolved services;
- an argument to `new Container()`, which takes none;
- a key or alias target that isn't a `Token` or a class (only possible from plain JavaScript or a cast);
- an alias to itself;
- a factory that isn't a function, or a class that isn't a constructor;
- an unknown lifetime;
- a dispose hook on a transient, or a dispose hook that isn't a function;
- registering a key both as a multi list and as a single service (with or without `override`), or shadowing a multi
  list with a scope value;
- `get` on a multi key, or `getAll` on a single one.

### Messages name the whole path

When resolution fails deep inside the graph, the message names every service on the way, so you can see which
registration to fix:

```ts
import {
  CircularDependencyError,
  Container,
  NotRegisteredError,
  Token,
} from '@kiotajs/core';

class Config {}
class Database {}
class Repository {}
class Service {}

const container = new Container()
  .factory(Service, (r) => (r.get(Repository), new Service()))
  .factory(Repository, (r) => (r.get(Database), new Repository()))
  .factory(Database, (r) => (r.get(Config), new Database()));

try {
  container.get(Service);
} catch (error) {
  if (error instanceof NotRegisteredError) {
    console.log(error.message);
    // No service is registered for Config (while resolving Service -> Repository -> Database). If ...
    //   Service: registered at …
    //   Repository: registered at …
    //   Database: registered at …
  }
}

const A = new Token<unknown>('A');
const B = new Token<unknown>('B');
const loop = new Container()
  .factory(A, (r) => r.get(B))
  .factory(B, (r) => r.get(A));

try {
  loop.get(A);
} catch (error) {
  if (error instanceof CircularDependencyError) {
    console.log(error.message);
    // Circular dependency: Token(A) -> Token(B) -> Token(A).
    //   Token(A): registered at …
    //   Token(B): registered at …
  }
}
```

When the service that needs the missing key is a singleton, as `Database` is here, the message goes on with a hint:
`If Config is a value each scope provides (scope.value), Database can't see it, since it is a singleton: register
Database as scoped.` A value an interceptor puts in the request's scope, such as the current user, is the usual case.

### Messages say where each service was registered

The container remembers the file, line and column of every `value`, `factory`, `class` and `alias` call (not of
`scope.value`, which runs on every request). An error that names keys ends with one line per key it knows the registration of, so you can jump
straight to the code to fix. The same sites are on the error's `sites` property, a `Map` from key to `file:line:column`,
in the order the keys are named. Paths are relative to the working directory.

```text
No service is registered for Config (while resolving Service -> Repository -> Database). If ...
  Service: registered at src/app.ts:13:4
  Repository: registered at src/app.ts:14:4
  Database: registered at src/app.ts:15:4
```

Which keys get a line:

| Error                     | Sites listed                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `NotRegisteredError`      | Every service on the path to the missing key (which has none, being missing).         |
| `CircularDependencyError` | Every key on the path.                                                                |
| `ScopeError`              | The services on the path, and the scoped service.                                     |
| `ServiceNotCreatedError`  | The services on the path, and the one whose factory failed (the exact `multi` entry). |
| `RegistrationError`       | For a duplicate key, or a key mixing multi and single, the earlier registration.      |
| `ContainerBuildError`     | Each failure's own lines, indented under it.                                          |

```ts
import { Container, RegistrationError, Token } from '@kiotajs/core';

const Port = new Token<number>('Port');
const container = new Container().value(Port, 3000);

try {
  container.value(Port, 8080);
} catch (error) {
  if (error instanceof RegistrationError) {
    console.log(error.message);
    // Token(Port) is already registered. To replace it, ...
    //   Token(Port): registered at …  (the first registration, line 4 here)
    console.log(error.sites.get(Port)); // the same file:line:column
  }
}
```

The site is the first stack frame outside the container's own code, so `class` and helper modules that call
`factory` for you report your line, not the container's. When a key registered with `{ multi: true }` is on the path,
its line is the entry involved, not the list's first. Capturing the stack on every registration, `scope.value`
included, is cheap: it is only turned into text when an error needs it.

Sites come from the JavaScript the runtime runs:

- Running compiled code from `dist/`, they point at the `.js` files unless you start Node with `--enable-source-maps`,
  which maps them back to the TypeScript.
- In a bundle, the container shares a file with your code, so it can't tell its frames from yours and lists no sites.

### Factory errors keep their cause

When a factory throws, `ServiceNotCreatedError` wraps the error, names the chain of services, and keeps the original
as `cause`, with its own stack:

```ts
import { Container, ServiceNotCreatedError } from '@kiotajs/core';

class Config {}
class App {}

const container = new Container()
  .factory(Config, () => {
    throw new RangeError('PORT must be a number');
  })
  .factory(App, (r) => (r.get(Config), new App()));

try {
  container.get(App);
} catch (error) {
  if (error instanceof ServiceNotCreatedError) {
    console.log(error.message);
    // Could not create Config (while resolving App -> Config): PORT must be a number
    //   App: registered at …
    //   Config: registered at …
    console.log(error.key === Config); // true: the service whose factory failed
    console.log(error.cause instanceof RangeError); // true
  }
}
```

A container error raised inside a factory (a missing dependency, a cycle, a scope mistake, or a dependency that itself
failed) is passed through as it is, since it already names its path. A factory that throws is not cached, so the next
`get` runs it again.
