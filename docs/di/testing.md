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
  constructor(private readonly now: () => Date) {}
  greet(): string {
    return this.now().getHours() < 12 ? 'Good morning' : 'Good afternoon';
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

**Fakes registered first with `keep-first`.** Register test doubles, then the real wiring, whose registrations for
those keys are skipped. See [`keep-first` for test doubles](#keep-first-for-test-doubles).

**`validate()` in a test.** One test that builds the production container and calls `validate()` catches every
missing registration and broken singleton before deploy:

```ts no-check
import { it } from 'vitest';
import { createContainer } from '../src/container.js'; // your app's wiring

it('wires every singleton', async () => {
  const container = createContainer();
  try {
    await container.validate();
  } finally {
    await container.dispose();
  }
});
```

## Conflict policy

By default, registering a key twice throws `RegistrationError`: two modules claiming the same key is usually a
mistake. `new Container({ onConflict })` changes that:

| `onConflict`   | A second registration for a key          |
| -------------- | ---------------------------------------- |
| `'error'`      | Throws `RegistrationError`. The default. |
| `'keep-first'` | Is ignored; the first one stays.         |

The policy also applies to scope values. Multi registrations add to their list and never conflict.

### `keep-first` for test doubles

Register your fakes first, then the app's real modules. The app's registrations for keys you already filled are
skipped:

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
  constructor(private readonly mailer: Mailer) {}
  async run(email: string): Promise<void> {
    await this.mailer.send(email);
  }
}

// The app's own wiring, shared with production.
function registerApp(container: Container): void {
  container
    .class(MailerToken, SmtpMailer)
    .factory(Signup, (r) => new Signup(r.get(MailerToken)));
}

const sent: string[] = [];
const container = new Container({ onConflict: 'keep-first' }).value(
  MailerToken,
  {
    send: (to) => {
      sent.push(to);
      return Promise.resolve();
    },
  },
);
registerApp(container); // its SmtpMailer is skipped

await container.get(Signup).run('ada@example.com');
console.log(sent); // ['ada@example.com']
```

`keep-first` only skips a registration of the same kind. A key is either a list or a single service whatever the
policy, so a fake for a key the app registers with `{ multi: true }` must be registered with `{ multi: true }` too, and
then it is added to the app's list rather than replacing it. Registering a single fake for a list key (or the other way
round) throws `RegistrationError`. To replace a whole list, leave its module out of the test's wiring.
