# Registering services

> **Package:** `@kiotajs/core`

You register each service once, at startup, under a key, with a recipe that says how to build it. This page covers the
keys, the four ways to register, multi registrations and async factories. [Resolving services](resolution.md) covers
asking for them, and lifetimes.

## Keys

A key is what you register a service under and ask for it by. There are two kinds:

| Key          | Example                       | Typed `get`                       |
| ------------ | ----------------------------- | --------------------------------- |
| A class      | `Database`, `Logger`          | Yes: returns the class's instance |
| A `Token<T>` | `new Token<Config>('Config')` | Yes: returns `T`                  |

Abstract classes work too, which makes them a natural key for an interface you want to swap implementations of:

```ts
import { Container, Token } from '@kiotajs/core';

abstract class Logger {
  abstract log(message: string): void;
}

class ConsoleLogger extends Logger {
  log(message: string): void {
    console.log(message);
  }
}

// A token for a plain interface, which has no runtime value to use as a key.
interface Clock {
  now(): Date;
}
const ClockToken = new Token<Clock>('Clock');
// And one for a plain value.
const Port = new Token<number>('Port');

const container = new Container()
  .class(Logger, ConsoleLogger)
  .value(ClockToken, { now: () => new Date() })
  .value(Port, 8080);

container.get(Logger).log('hello'); // typed as Logger
const now = container.get(ClockToken).now(); // typed as Clock
const port = container.get(Port); // typed as number
console.log(now, port);
```

Two tokens are always different keys, even with the same description; the description only shows up in error
messages, as `Token(Config)`. Export a token from one module and import it wherever it is used.

Registrations are type-checked against the key. Registering a string under `Token<number>`, or a factory or class
whose instances don't match the key's type, is a compile error. From plain JavaScript, which has no compile step,
registering anything else as a key (`undefined`, a string, a plain object) throws `RegistrationError`, and resolving one
throws `NotRegisteredError`.

## Registration methods

There are four ways to register a service. All of them return the container, so they chain.

### `value(key, value, options?)`

Registers an object or primitive that already exists. `get` returns it as is. The container never disposes a value:
whoever created it owns it.

```ts
import { Container, Token } from '@kiotajs/core';

const Env = new Token<Record<string, string | undefined>>('Env');
const StartedAt = new Token<number>('StartedAt');

const container = new Container()
  .value(Env, process.env)
  .value(StartedAt, Date.now());

console.log(container.get(Env).NODE_ENV, container.get(StartedAt));
```

### `factory(key, deps, factory, options?)` and `factory(key, factory, options?)`

Registers a function that builds the service. It handles anything: constructors with arguments, setup code,
configuration. For a class that only needs services passed to its constructor, [`class(ctor,
deps)`](#classctor-deps-options-and-classkey-ctor-deps-options) is shorter.

The first form names the keys of the services it needs, and gets them as its arguments, in that order.
[`build`](building.md#what-build-checks) can then check them without running it. The second gets a resolver to ask for
them, for what a list of keys can't say: an optional service, a [multi list](#multi-registrations), or one that depends
on another's value.

```ts
import { Container, Token } from '@kiotajs/core';

interface MailerOptions {
  readonly host: string;
  readonly port: number;
}
const MailerOptionsToken = new Token<MailerOptions>('MailerOptions');

class Mailer {
  readonly options: MailerOptions;
  constructor(options: MailerOptions) {
    this.options = options;
  }
  send(to: string): string {
    return `sent to ${to} via ${this.options.host}`;
  }
}

class SignupService {
  readonly #mailer: Mailer;
  constructor(mailer: Mailer) {
    this.#mailer = mailer;
  }
  signUp(email: string): string {
    return this.#mailer.send(email);
  }
}

const container = new Container()
  .value(MailerOptionsToken, { host: 'smtp.local', port: 25 })
  // Names what it needs.
  .factory(Mailer, [MailerOptionsToken], (options) => new Mailer(options))
  // Asks the resolver.
  .factory(SignupService, (r) => new SignupService(r.get(Mailer)));

console.log(container.get(SignupService).signUp('ada@example.com'));
```

The options are:

| Option     | Values                                              | Default       |
| ---------- | --------------------------------------------------- | ------------- |
| `lifetime` | `'singleton'`, `'scoped'` or `'transient'`          | `'singleton'` |
| `dispose`  | `(instance) => unknown`; singletons and scoped only | none          |
| `multi`    | `true` to add to a list rather than claim the key   | `false`       |

See [Lifetimes](resolution.md#lifetimes), [Disposal](disposal.md) and [Multi registrations](#multi-registrations).

### `class(ctor, options?)` and `class(key, ctor, options?)`

Shorthand for a factory that calls `new ctor()`, for classes whose constructor takes no arguments. The second form
registers the class under another key, such as an abstract base class or a token:

```ts
import { Container, Token } from '@kiotajs/core';

abstract class Cache {
  abstract get(key: string): string | undefined;
  abstract set(key: string, value: string): void;
}

class MemoryCache extends Cache {
  readonly #entries = new Map<string, string>();
  get(key: string): string | undefined {
    return this.#entries.get(key);
  }
  set(key: string, value: string): void {
    this.#entries.set(key, value);
  }
}

class IdGenerator {
  #next = 0;
  next(): number {
    return ++this.#next;
  }
}

const SessionCache = new Token<Cache>('SessionCache');

const container = new Container()
  .class(IdGenerator) // under its own class
  .class(Cache, MemoryCache) // under its base class
  .class(SessionCache, MemoryCache); // under a token

container.get(Cache).set('a', '1');
console.log(container.get(Cache).get('a')); // '1': the same singleton
console.log(container.get(SessionCache).get('a')); // undefined: another registration, another instance
```

A class whose constructor needs arguments takes the keys of its dependencies, below, or a `factory`.

### `class(ctor, deps, options?)` and `class(key, ctor, deps, options?)`

For a class whose constructor takes services, list their keys in the order of its parameters. Each resolution builds it
with `new ctor(...)` and the services those keys resolve to. TypeScript checks each key against its parameter, and that
none is missing:

```ts
import { Container, Token } from '@kiotajs/core';

interface MailerOptions {
  readonly host: string;
}
const MailerOptionsToken = new Token<MailerOptions>('MailerOptions');

class Mailer {
  readonly options: MailerOptions;
  constructor(options: MailerOptions) {
    this.options = options;
  }
  send(to: string): string {
    return `sent to ${to} via ${this.options.host}`;
  }
}

class SignupService {
  readonly #mailer: Mailer;
  constructor(mailer: Mailer) {
    this.#mailer = mailer;
  }
  signUp(email: string): string {
    return this.#mailer.send(email);
  }
}

const container = new Container()
  .value(MailerOptionsToken, { host: 'smtp.local' })
  .class(Mailer, [MailerOptionsToken])
  .class(SignupService, [Mailer], { lifetime: 'scoped' });

const scope = container.createScope();
try {
  console.log(scope.get(SignupService).signUp('ada@example.com'));
} finally {
  await scope.dispose();
}
```

Because the keys are named up front, [`build`](building.md#what-build-checks) checks them before it builds anything, and
for services it doesn't build, such as scoped ones. For an async service (its key typed as a promise), an optional one, a
multi list or any setup, use `factory`.

### `alias(key, target)`

Makes `key` resolve to whatever `target` resolves to. The two share the instance, the lifetime and the disposal:
an alias is another name, not another service.

```ts
import { Container } from '@kiotajs/core';

abstract class Reader {
  abstract read(): string;
}
abstract class Writer {
  abstract write(text: string): void;
}

class FileStore implements Reader, Writer {
  #text = '';
  read(): string {
    return this.#text;
  }
  write(text: string): void {
    this.#text = text;
  }
}

const container = new Container()
  .class(FileStore)
  .alias(Reader, FileStore)
  .alias(Writer, FileStore);

container.get(Writer).write('hello');
console.log(container.get(Reader).read()); // 'hello'
console.log(container.get(Reader) === container.get(FileStore)); // true
```

Aliases can point at other aliases. An alias to itself is refused when you register it; a longer loop (`a -> b -> a`)
throws `CircularDependencyError` when it is resolved, and `build()` reports it at startup.

## Multi registrations

Pass `{ multi: true }` to `value`, `factory` or `class` to add to a list instead of claiming the key. Several modules
can then contribute to one extension point, such as routes, middleware, health checks or plugins, and a consumer reads
the whole list with `getAll`:

```ts
import { Container, Token } from '@kiotajs/core';

interface HealthCheck {
  readonly name: string;
  check(): Promise<boolean>;
}
const HealthChecks = new Token<HealthCheck>('HealthChecks');

class HealthService {
  readonly #checks: readonly HealthCheck[];
  constructor(checks: readonly HealthCheck[]) {
    this.#checks = checks;
  }
  async report(): Promise<Record<string, boolean>> {
    const results = await Promise.all(
      this.#checks.map(async (c) => [c.name, await c.check()] as const),
    );
    return Object.fromEntries(results);
  }
}

// Each module registers its own check, without knowing about the others.
function registerDatabaseModule(container: Container): void {
  container.value(
    HealthChecks,
    { name: 'database', check: () => Promise.resolve(true) },
    { multi: true },
  );
}

function registerQueueModule(container: Container): void {
  container.factory(
    HealthChecks,
    () => ({ name: 'queue', check: () => Promise.resolve(false) }),
    { multi: true },
  );
}

const container = new Container();
registerDatabaseModule(container);
registerQueueModule(container);
container.factory(
  HealthService,
  (r) => new HealthService(r.getAll(HealthChecks)),
);

console.log(await container.get(HealthService).report()); // { database: true, queue: false }
```

The rules:

- `getAll` returns the entries in registration order, and `[]` when there are none.
- Each entry has its own lifetime and dispose hook, as if it were a registration of its own.
- A key is either a list or a single service, never both. Registering a key both ways, or calling `get` on a multi key
  (or `getAll` on a single one), throws `RegistrationError`.
- Multi registrations never conflict; one with `{ override: true }` replaces the whole list (see
  [Replacing a registration](testing.md#replacing-a-registration)).
- Lists belong to the container. A scope sees the container's list, and can't add to it or shadow it: `getAll` in a
  scope ignores the scope's values.

## Async factories

A factory may return a promise. Make the key's type a promise too, so `get` is typed as one:

```ts
import { Container, Token } from '@kiotajs/core';

interface Pool {
  query(sql: string): Promise<string[]>;
  end(): Promise<void>;
}

async function connect(url: string): Promise<Pool> {
  await new Promise((resolve) => setTimeout(resolve, 10)); // pretend to connect
  return {
    query: (sql) => Promise.resolve([`${url}: ${sql}`]),
    end: () => Promise.resolve(),
  };
}

const DatabaseUrl = new Token<string>('DatabaseUrl');
const PoolToken = new Token<Promise<Pool>>('Pool');

class UserRepository {
  readonly #pool: Pool;
  constructor(pool: Pool) {
    this.#pool = pool;
  }
  findAll(): Promise<string[]> {
    return this.#pool.query('select * from users');
  }
}
const UsersToken = new Token<Promise<UserRepository>>('UserRepository');

const container = new Container()
  .value(DatabaseUrl, 'postgres://localhost/app')
  .factory(PoolToken, (r) => connect(r.get(DatabaseUrl)), {
    dispose: (pool) => pool.end(), // receives the Pool, not the promise
  })
  .factory(UsersToken, async (r) => new UserRepository(await r.get(PoolToken)));

const [a, b] = await Promise.all([
  container.get(UsersToken),
  container.get(UsersToken),
]);
console.log(a === b); // true: concurrent callers share one promise
console.log(await a.findAll());
await container.dispose(); // waits for pending promises, then ends the pool
```

How async services behave:

- A singleton or scoped async service caches its promise, so every caller, including concurrent ones, shares a single
  build.
- If the promise rejects, it is dropped from the cache, so the next `get` tries again. That makes a failed connection
  at startup retryable.
- A rejection is wrapped in `ServiceNotCreatedError`, with the original error as `cause`, just like a synchronous throw.
- A dispose hook receives the resolved value, and is skipped if the promise rejected. An object the promise resolves to
  is disposed with `Symbol.asyncDispose` or `Symbol.dispose` like any other.
- A cycle between async factories that resolve through their resolver rejects with `CircularDependencyError` rather than
  hanging forever. Through a captured container it hangs; see [Always resolve through the
  resolver](resolution.md#always-resolve-through-the-resolver).
- A container or scope waits for its pending async instances before disposing the instances it owns. The container
  disposes its open scopes first, so they may close before a pending singleton has settled.
- Any promise-like value counts. The container follows it once and `get` returns a native promise, so a lazy thenable
  (a query builder that runs on `then`) runs once, but a custom thenable's extra methods (a `cancel`, say) don't
  survive the trip through the container.

Retrying a failed connection:

```ts
import { Container, ServiceNotCreatedError, Token } from '@kiotajs/core';

let attempts = 0;
const Connection = new Token<Promise<string>>('Connection');

const container = new Container().factory(Connection, () =>
  ++attempts < 3
    ? Promise.reject(new Error('ECONNREFUSED'))
    : Promise.resolve('connected'),
);

async function connectWithRetry(): Promise<string> {
  for (;;) {
    try {
      return await container.get(Connection);
    } catch (error) {
      if (!(error instanceof ServiceNotCreatedError)) throw error;
      console.log(`attempt ${String(attempts)} failed:`, error.message);
    }
  }
}

console.log(await connectWithRetry()); // 'connected', on the third attempt
```
