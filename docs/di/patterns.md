# Patterns and pitfalls

> **Package:** `@kiotajs/core`

**Group registrations into modules.** A function per feature that takes the container keeps wiring next to the code it
wires, and lets tests reuse it:

```ts
import { Container, Token } from '@kiotajs/core';

const Routes = new Token<string>('Routes');

function usersModule(container: Container): Container {
  return container.value(Routes, '/users', { multi: true });
}

function ordersModule(container: Container): Container {
  return container.value(Routes, '/orders', { multi: true });
}

const container = [usersModule, ordersModule].reduce(
  (c, register) => register(c),
  new Container(),
);
console.log(container.getAll(Routes)); // ['/users', '/orders']
```

**Break a cycle with a lazy getter.** If two services genuinely need each other, have one resolve the other when it is
used rather than when it is built. A lazy lookup starts a fresh resolution, so it isn't a cycle:

```ts
import { Container } from '@kiotajs/core';

class Parent {
  constructor(private readonly getChild: () => Child) {}
  describe(): string {
    return `parent of ${this.getChild().name}`;
  }
}
class Child {
  readonly name = 'child';
  constructor(readonly parent: Parent) {}
}

const container = new Container()
  .factory(Parent, (r) => new Parent(() => r.get(Child)))
  .factory(Child, (r) => new Child(r.get(Parent)));

console.log(container.get(Parent).describe()); // 'parent of child'
```

The resolver stays usable after the factory returns. What it creates later is newer, so it is disposed first; see
[disposal order](disposal.md#order).

**Close transients yourself.** The container never keeps a transient, so it never disposes one. If a transient holds a
resource, make it scoped instead, or close it where you use it (`using conn = container.get(Connection)`).

**Register scope values before resolving.** A scoped instance is built once. If it was built before you registered a
scope value it needs, it never sees it.

**Don't hide failures with `getOptional`.** It returns `undefined` only when nothing is registered. If you want "use it
if it works", catch the error explicitly.

**Build at startup.** `await container.build()` once, before listening, turns most wiring mistakes into one
clear error at boot.

**Share one transaction through a scope.** To run several services on one database transaction, start a scope that
holds the transaction as a scope value under the key they ask for the database by, and make those services scoped. Make
that key a scoped service too, returning the database kept under a key of its own: a service left a singleton by mistake
then fails `build` instead of writing outside the transaction. [One transaction across several
services](../recipes.md#one-transaction-across-several-services) shows it in an application.
