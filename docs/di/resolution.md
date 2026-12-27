# Resolving services

> **Package:** `@kiotajs/core`

Once registered, services are resolved by key: from the container, from a scope, or from inside another service's
factory. The lifetime of each registration decides whether a resolve builds a new instance or returns a kept one, and
scopes keep instances for one unit of work, such as a request.

## Resolution methods

A container and a scope both have the same four methods for reading services. A factory's resolver has them too.

| Method             | Returns                                          | When nothing is registered  |
| ------------------ | ------------------------------------------------ | --------------------------- |
| `get(key)`         | The service                                      | Throws `NotRegisteredError` |
| `getOptional(key)` | The service, or `undefined`                      | Returns `undefined`         |
| `getAll(key)`      | Every `multi` registration for the key, in order | Returns `[]`                |
| `has(key)`         | Whether the key is registered, following aliases | Returns `false`             |

`has` also returns `false` for an alias chain that loops or ends at nothing, since `get` could not resolve it. `get`
and `getOptional` throw `CircularDependencyError` for the loop.

`getOptional` is for dependencies that are genuinely optional, such as a metrics client that only exists in
production:

```ts
import { Container, Token } from '@kiotajs/core';

interface Metrics {
  increment(name: string): void;
}
const MetricsToken = new Token<Metrics>('Metrics');

class Checkout {
  readonly #metrics: Metrics | undefined;
  constructor(metrics: Metrics | undefined) {
    this.#metrics = metrics;
  }
  pay(): string {
    this.#metrics?.increment('checkout.paid');
    return 'paid';
  }
}

const container = new Container().factory(
  Checkout,
  (r) => new Checkout(r.getOptional(MetricsToken)),
);

console.log(container.get(Checkout).pay()); // works without metrics
console.log(container.has(MetricsToken)); // false
```

`getOptional` only forgives a missing registration. If the service is registered but its factory throws, or an alias
loops, it throws just like `get`: a broken service shouldn't look like an absent one.

### Always resolve through the resolver

A factory should get its dependencies from the resolver it receives, not from a container it captured:

```ts
import { Container } from '@kiotajs/core';

class A {}
class B {
  readonly a: A;
  constructor(a: A) {
    this.a = a;
  }
}

const container = new Container().class(A);

// Good: the container sees that B depends on A.
container.factory(B, (r) => new B(r.get(A)));

// Avoid: `container.get(A)` inside the factory works, but the container
// cannot tell it is a dependency of B, so a missing service or a cycle is
// reported without the path through B, and a scope's own services are not
// visible to it.
```

The resolver tracks the chain of services being built, so errors name the whole path
(`No service is registered for Token(Config) (while resolving UserService -> Database).`). From a scope, the resolver
also sees the scope's values and scoped services, which a captured container cannot.

A captured container also can't catch an async singleton that needs itself. If an async factory resolves its own key
through a captured container, it gets back its own unfinished promise, and awaiting that never ends: no
`CircularDependencyError`, just a hang. Through the resolver, the same mistake throws `CircularDependencyError`.

### Break a cycle with a lazy getter

If two services genuinely need each other, have one resolve the other when it is used rather than when it is built. A
lookup after the factory has returned starts a fresh resolution, so it isn't a cycle:

```ts
import { Container } from '@kiotajs/core';

class Parent {
  readonly #getChild: () => Child;
  constructor(getChild: () => Child) {
    this.#getChild = getChild;
  }
  describe(): string {
    return `parent of ${this.#getChild().name}`;
  }
}
class Child {
  readonly name = 'child';
  readonly parent: Parent;
  constructor(parent: Parent) {
    this.parent = parent;
  }
}

const container = new Container()
  .factory(Parent, (r) => new Parent(() => r.get(Child)))
  .factory(Child, (r) => new Child(r.get(Parent)));

console.log(container.get(Parent).describe()); // 'parent of child'
```

What it creates then is newer, so it is [disposed first](disposal.md#order).

## Lifetimes

The lifetime decides how often a factory runs and who keeps the result.

| Lifetime    | Instances                                              | Disposed by         |
| ----------- | ------------------------------------------------------ | ------------------- |
| `singleton` | One per container, shared by every scope (the default) | `container.dispose` |
| `transient` | A new one on every `get`                               | Nobody: the caller  |
| `scoped`    | One per scope                                          | `scope.dispose`     |

Values are always the same object, and never disposed.

```ts
import { Container } from '@kiotajs/core';

let created = 0;
class Service {
  readonly id = ++created;
}
class Shared extends Service {}
class PerRequest extends Service {}

const container = new Container()
  .class(Service, { lifetime: 'transient' })
  .class(Shared) // singleton, the default
  .class(PerRequest, { lifetime: 'scoped' });

console.log(container.get(Service) === container.get(Service)); // false: new each time

const first = container.createScope();
const second = container.createScope();

console.log(first.get(Shared) === second.get(Shared)); // true: one per container
console.log(first.get(PerRequest) === first.get(PerRequest)); // true: one per scope
console.log(first.get(PerRequest) === second.get(PerRequest)); // false: each scope has its own

await first.dispose();
await second.dispose();
```

### Choosing a lifetime

- **Singleton**, the default, for anything expensive or stateful that the whole app shares: connection pools, HTTP
  clients, configuration, caches, loggers.
- **Scoped** for anything tied to one unit of work: the current user, a database transaction, a request logger with the
  request id.
- **Transient** for cheap, stateless helpers, or when each caller needs its own copy.

### The scope rule

A scoped service can only be resolved from a scope. Resolving it from the root container, or from a singleton's
factory, throws `ScopeError`:

```ts
import { Container, ScopeError } from '@kiotajs/core';

class CurrentUser {
  name = 'anonymous';
}
class AuditLog {
  readonly user: CurrentUser;
  constructor(user: CurrentUser) {
    this.user = user;
  }
}

const container = new Container()
  .class(CurrentUser, { lifetime: 'scoped' })
  // A mistake: this singleton would keep the first request's user forever.
  .class(AuditLog, [CurrentUser]);

const scope = container.createScope();
try {
  scope.get(AuditLog);
} catch (error) {
  console.log(error instanceof ScopeError); // true
  // CurrentUser is scoped and cannot be resolved outside a scope (while resolving AuditLog). ...
  //   AuditLog: registered at …
  //   CurrentUser: registered at …
  console.log((error as Error).message);
}
await scope.dispose();
```

A singleton lives as long as the container, so letting it capture one scope's instance would keep that instance (and
the request it belongs to) alive and shared across every later request. Make `AuditLog` scoped or transient instead.
A transient can depend on a scoped service, as long as it too is resolved from a scope.

## Scopes

A scope is a unit of work, such as one HTTP request, one queue message or one test. `container.createScope()` starts
one; it shares the container's registrations and singletons, keeps its own scoped instances, and disposes them when
you call `scope.dispose()`.

`container.withScope(work)` does all three in one call: it starts a scope, runs `work` with it, and disposes the scope
once `work` returns or throws, then resolves to what `work` returned. If `work` throws, the error is rethrown after
disposal; if disposal fails as well, both are rethrown in an `AggregateError`, the work's error first.

### Scope values

`scope.value(key, value)` registers a value that only this scope sees. It is the way to hand the current request, user
or transaction to the services that need them:

```ts
import { Container, Token } from '@kiotajs/core';

interface Request {
  readonly id: string;
  readonly userId: string;
}
const RequestToken = new Token<Request>('Request');

class RequestLogger {
  readonly #request: Request;
  constructor(request: Request) {
    this.#request = request;
  }
  info(message: string): string {
    return `[${this.#request.id}] ${message}`;
  }
}

class OrderService {
  readonly #request: Request;
  readonly #log: RequestLogger;
  constructor(request: Request, log: RequestLogger) {
    this.#request = request;
    this.#log = log;
  }
  listOrders(): string {
    return this.#log.info(`orders for ${this.#request.userId}`);
  }
}

const container = new Container()
  .factory(RequestLogger, (r) => new RequestLogger(r.get(RequestToken)), {
    lifetime: 'scoped',
  })
  .factory(
    OrderService,
    (r) => new OrderService(r.get(RequestToken), r.get(RequestLogger)),
    { lifetime: 'scoped' },
  );

function handle(request: Request): Promise<string> {
  // `withScope` disposes the scope when the work returns or throws.
  return container.withScope((scope) =>
    scope.value(RequestToken, request).get(OrderService).listOrders(),
  );
}

console.log(await handle({ id: 'req-1', userId: 'ada' })); // [req-1] orders for ada
console.log(await handle({ id: 'req-2', userId: 'grace' })); // [req-2] orders for grace
```

The rules for scope values:

- Scoped and transient services resolved from the scope can depend on them. Singletons can't, since they belong to the
  container and must not see one scope's data.
- A scope value shadows the container's registration for the same key, so a scope can override a default:

  ```ts
  import { Container, Token } from '@kiotajs/core';

  const Locale = new Token<string>('Locale');
  const container = new Container().value(Locale, 'en');

  const french = container.createScope().value(Locale, 'fr');
  console.log(container.get(Locale), french.get(Locale)); // en fr
  await french.dispose();
  ```

- A key the container registered with `{ multi: true }` can't be shadowed: a scope value for it throws
  `RegistrationError`.
- Register scope values before resolving anything that needs them. A scoped instance is built once, with whatever it
  saw then.
- A second value for the same key in the same scope throws `RegistrationError`.

### A scope per request

A server uses one scope per request: it creates a scope when the request arrives, puts the request in it, resolves what
handles it from the scope, and disposes the scope when the response is done, as `handle` does above.
[`Application`](../application.md) does all of this for you: use it rather than wiring scopes to a server by hand.

### Disposing scopes

Always dispose a scope when its work ends: with `container.withScope`, with `await scope.dispose()` in a `finally`, or
with `await using` where the runtime has it (see [Disposing twice, and using after
disposal](disposal.md#disposing-twice-and-using-after-disposal)). It disposes the scoped instances the scope created,
newest first. A scope that is never disposed never closes its transactions or connections, and the container keeps it in
its list of open scopes until the container itself is disposed.

Using a disposed scope throws `DisposedError`. Disposing the container disposes every scope still open first.
