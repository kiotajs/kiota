# Dependency injection

> **Package:** `@kiotajs/core`

`@kiotajs/core` holds a typed dependency injection container with no dependencies of its own. It builds your services,
hands each one the services it needs, keeps the ones that should be shared, and closes them again at shutdown.

Every [application](../application.md) is built on a container, `app.container`: it gives each request its own scope
and resolves handlers from it. These pages cover the container on its own, and every example in them runs without an
application.

## Quick start

A container is a list of recipes. You register each service once, at startup, and then ask the container for what you
need. Here is a small app with a config object, a database client that the whole app shares, a repository, and a
per-request context:

```ts
import { Container, Token } from '@kiotajs/core';

// 1. The services. Nothing here knows about the container.
interface Config {
  readonly databaseUrl: string;
}

class Database {
  open = true;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  query(sql: string): string[] {
    return [`${this.url}: ${sql}`];
  }
  close(): void {
    this.open = false;
  }
}

class UserRepository {
  readonly #db: Database;
  constructor(db: Database) {
    this.#db = db;
  }
  findAll(): string[] {
    return this.#db.query('select * from users');
  }
}

class RequestContext {
  readonly requestId = crypto.randomUUID();
}

// 2. Keys. A class is its own key; a Token names anything else.
const ConfigToken = new Token<Config>('Config');

// 3. The recipes.
const container = new Container()
  .value(ConfigToken, { databaseUrl: 'postgres://localhost/app' })
  .factory(Database, (r) => new Database(r.get(ConfigToken).databaseUrl), {
    dispose: (db) => {
      db.close();
    },
  })
  .class(UserRepository, [Database])
  .class(RequestContext, { lifetime: 'scoped' });

// 4. Check every singleton can be built before serving anything.
await container.build();

// 5. Use it. One scope per request.
const scope = container.createScope();
const users = scope.get(UserRepository).findAll();
const context = scope.get(RequestContext);
console.log(context.requestId, users);
await scope.dispose();

// 6. Shut down: closes the database.
const db = container.get(Database);
await container.dispose();
console.log(db.open); // false
```

Things to notice:

- `get` is fully typed: `container.get(Database)` returns a `Database` and `container.get(ConfigToken)` a `Config`,
  with no casts.
- A factory receives a resolver (`r`) and asks it for its dependencies. That is how the container knows what depends on
  what, so it can report a missing service or a cycle with the whole chain that led to it.
- A class whose constructor only takes services needs no factory: `class(UserRepository, [Database])` lists the keys of
  its parameters, in order, and TypeScript checks each against its parameter.
- Registration methods return the container, so they chain.

## In this section

- [Registering services](registration.md): keys, `value`, `factory`, `class`, `alias`, multi registrations and async
  factories.
- [Resolving services](resolution.md): `get` and friends, lifetimes, scopes and scope values.
- [Disposal](disposal.md): how and in which order the container closes what it built.
- [Building and errors](building.md): checking the container at startup, observing it, and reading its errors.
- [Testing with the container](testing.md): test doubles and replacing a registration.
- [Container API](reference.md)
