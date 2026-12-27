# Testing with the container

> **Package:** `@kiotajs/core`

Tests can build the container fresh, replace services with test doubles, and check the real wiring, all without an
application. For testing a whole application, see [Testing](../testing.md).

## Three approaches

Three approaches work well, often together.

**A fresh container per test.** Build the container in a function your app and your tests share, so every test starts
clean and disposes what it built:

```ts
import { Container, Token } from '@kiotajs/core';

const Clock = new Token<() => Date>('Clock');

class Greeter {
  readonly #now: () => Date;
  constructor(now: () => Date) {
    this.#now = now;
  }
  greet(): string {
    return this.#now().getHours() < 12 ? 'Good morning' : 'Good afternoon';
  }
}

function createContainer(options: { clock?: () => Date } = {}): Container {
  return new Container()
    .value(Clock, options.clock ?? (() => new Date()))
    .factory(Greeter, (r) => new Greeter(r.get(Clock)));
}

// In a test:
const container = createContainer({
  clock: () => new Date('2026-01-01T09:00:00'),
});
try {
  console.log(container.get(Greeter).greet()); // 'Good morning'
} finally {
  await container.dispose();
}
```

**Fakes registered over the real wiring with `override`.** Register the real wiring, then each test double with
`{ override: true }`, which replaces the real registration. See [Replacing a registration](#replacing-a-registration).

**`build()` in a test.** One test that builds the production container and calls `build()` catches every
missing registration and broken singleton before deploy:

```ts no-check
import { it } from 'vitest';
import { createContainer } from '../src/container.js'; // your app's wiring

it('wires every singleton', async () => {
  const container = createContainer();
  try {
    await container.build();
  } finally {
    await container.dispose();
  }
});
```

## Replacing a registration

Registering a key twice throws `RegistrationError`: two modules claiming the same key is usually a mistake, and a scope
value can't be set twice either. To replace a registration on purpose, such as with a test double, register again with
`{ override: true }` (`value`, `factory`, `class` and `alias` all take it). Run the app's real wiring first, then
override what the test fakes:

```ts
import { Container, Token } from '@kiotajs/core';

interface Mailer {
  send(to: string): Promise<void>;
}
const MailerToken = new Token<Mailer>('Mailer');

class SmtpMailer implements Mailer {
  async send(): Promise<void> {
    throw new Error('no network in tests');
  }
}

class Signup {
  readonly #mailer: Mailer;
  constructor(mailer: Mailer) {
    this.#mailer = mailer;
  }
  async run(email: string): Promise<void> {
    await this.#mailer.send(email);
  }
}

// The app's own wiring, shared with production.
function registerApp(container: Container): void {
  container
    .class(MailerToken, SmtpMailer)
    .factory(Signup, (r) => new Signup(r.get(MailerToken)));
}

const sent: string[] = [];
const container = new Container();
registerApp(container);
container.value(
  MailerToken,
  {
    send: (to) => {
      sent.push(to);
      return Promise.resolve();
    },
  },
  { override: true }, // replaces the SmtpMailer
);

await container.get(Signup).run('ada@example.com');
console.log(sent); // ['ada@example.com']
```

An override replaces whatever the key has, a whole `multi` list included, and the key takes the new registration's kind.
It is refused once the container has resolved a service or was built (such as when the app has started), since services
built by then may hold what it would replace: override right after the wiring. With nothing registered under the key, it
registers as usual.
