# Modules and plugins

> **Package:** `@kiotajs/core`

A `Module` is a function that receives the application (as `ApplicationSetup`, which leaves out `start` and `stop`) and
registers what one feature needs: services in `app.container`, routes and interceptors. `app.install(module)` runs it at
once. There is nothing else to it: no decorators, no module metadata.

A module, like a group's function, can't be `async`: nothing waits for it, so a route or an interceptor added after an
`await` would be missed. `install` and `group` throw for one. Do async work in an [`onStart`
hook](lifecycle.md#lifecycle-hooks), or before you set the application up.

A plugin is a module with settings, so it is a function that takes the settings and returns a module. A module typed
`Module` works on any engine; one typed `ExpressModule` (`Module<ExpressEngine>`) can use Express's request and response
types, and the `ExpressEngine` itself as `app.engine`, such as to add Express middleware to
`app.engine.express`. `FastifyModule` is the same for the [Fastify engine](fastify.md#plugins-and-hooks).

```ts
import { Application, Token, type Module } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

interface RequestTimer {
  readonly durations: number[];
}
const RequestTimerToken = new Token<RequestTimer>('RequestTimer');

// A plugin: settings in, module out. It works on any engine.
function requestTiming(options: { readonly limit: number }): Module {
  return (app) => {
    const timer: RequestTimer = { durations: [] };
    app.container.value(RequestTimerToken, timer);
    app.intercept(async (call, next) => {
      const start = performance.now();
      try {
        return await next.handle(call);
      } finally {
        timer.durations.push(performance.now() - start);
        if (timer.durations.length > options.limit) timer.durations.shift();
      }
    });
  };
}

const app = new Application(new ExpressEngine())
  .install(requestTiming({ limit: 100 }))
  .install((app) => app.get('/', () => 'ok'));

const client = await testClient(app);
try {
  await client.get('/');
  console.log(app.container.get(RequestTimerToken).durations.length); // 1
} finally {
  await client.close();
}
```

Order matters only where it would anyway: interceptors run in the order they were added, and two modules registering the
same key throw, unless the second passes `{ override: true }`, as a test that replaces a service with a double does
(see [Replacing a registration](di/testing.md#replacing-a-registration)).

## Modules in a group

A group can install a module too: `group.install(module)`. The module's routes, interceptors and exception handlers then
go into the group, so they take its prefix, its documentation (tags, responses) and its interceptors, and the module's
own interceptors and exception handlers apply only to its group's routes. Everything else it adds (services,
configuration, hooks) is the app's, as if it were installed on the app. The module's paths are relative to wherever it
is installed; `app.prefix` reads the group's prefix.

```ts
import { Application, HttpError, type Module } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const health: Module = (app) => {
  app.get('/health', () => ({ ok: true }));
};

const engine = new TestEngine();
const app = new Application(engine).install(health).group('/admin', (admin) => {
  admin
    .intercept((call, next) => {
      if (call.headers.get('authorization') !== 'Bearer staff') {
        throw new HttpError(401);
      }
      return next.handle(call);
    })
    .install(health);
});
await app.start();
try {
  console.log((await engine.get('/health')).status); // 200
  console.log((await engine.get('/admin/health')).status); // 401
} finally {
  await app.stop();
}
```

[Application structure](application-structure.md) shows a complete module, with its handlers and test, laid out in
files.

## Contributions from several modules

When several modules each add to one list, such as subscribers to events, plugins for a registry or checks for a
health endpoint, register each entry with `{ multi: true }` under one key, and read them all with `getAll`, in the order
the modules were installed. The module that uses the list needs no setup of its own for it, and the container holds
the list, so there is nothing to keep beside the app.

```ts
import { Application, Token, type ApplicationSetup } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

interface Subscriber {
  readonly event: string;
  handle(data: unknown): Promise<void>;
}
const Subscribers = new Token<Subscriber>('Subscribers');

class EventBus {
  constructor(private readonly subscribers: readonly Subscriber[]) {}
  async publish(event: string, data: unknown): Promise<void> {
    for (const subscriber of this.subscribers) {
      if (subscriber.event === event) await subscriber.handle(data);
    }
  }
}

const sent: string[] = [];
const app = new Application(new TestEngine())
  .install((app: ApplicationSetup) => {
    app.container.factory(EventBus, (r) => new EventBus(r.getAll(Subscribers)));
  })
  .install((app) => {
    app.container.value(
      Subscribers,
      {
        event: 'order.placed',
        handle: async () => {
          sent.push('email');
        },
      },
      { multi: true },
    );
  })
  .install((app) => {
    app.container.value(
      Subscribers,
      {
        event: 'order.placed',
        handle: async () => {
          sent.push('sms');
        },
      },
      { multi: true },
    );
  });
try {
  await app.start();
  await app.container.get(EventBus).publish('order.placed', { id: 'o1' });
  console.log(sent); // ['email', 'sms']
} finally {
  await app.stop();
}
```

An entry can be a `factory` too, so it gets its own dependencies. See [Registering services](di/registration.md) for
the other options.

A module function's parameter is `ApplicationSetup` (or `ApplicationSetup<ExpressEngine>`), for helpers that take the
app a module was given.
