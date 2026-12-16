# Application structure

> **Packages:** `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/testing`

kiota leaves the layout of your code to you, but it suits one folder per feature, each with a [module](modules.md) that
wires it: the services, the handlers, and the routes that use them. Only the module names lifetimes and paths, so the
rest is plain classes that a unit test can build by hand.

A typical layout:

```text
src/
  main.ts             creates the application, installs the modules, starts it
  users/
    repository.ts     storage, with no knowledge of HTTP
    handlers.ts       request handlers, as services
    require-user.ts   an interceptor
    module.ts         the wiring
test/
  users.test.ts       the feature, through a real engine
```

## A complete feature

The other pages show one piece each. Here is a users feature with all of them, laid out as it would be in files: a
repository, a domain error, handlers, an interceptor, a module that wires them, and a test. The comments mark where each
file starts.

```ts
import { z } from 'zod';
import {
  Application,
  HttpError,
  reply,
  service,
  type Call,
  type Interceptor,
  type Module,
  type RequestHandler,
} from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

// users/repository.ts: storage, with no knowledge of HTTP.
export class UserNotFoundError extends Error {}

export class UserRepository {
  readonly #users = new Map<string, string>();
  add(name: string): string {
    const id = String(this.#users.size + 1);
    this.#users.set(id, name);
    return id;
  }
  get(id: string): string {
    const name = this.#users.get(id);
    if (name === undefined) throw new UserNotFoundError(`No user ${id}`);
    return name;
  }
}

// users/handlers.ts: singletons that read the request from the call.
const NewUser = z.object({ name: z.string().min(1) });

export class CreateUserHandler implements RequestHandler {
  constructor(private readonly users: UserRepository) {}
  async handle(call: Call): Promise<unknown> {
    const { name } = await call.readBody(NewUser);
    const id = this.users.add(name);
    return reply(201, { id, name }, { location: `/users/${id}` });
  }
}

export class GetUserHandler implements RequestHandler {
  constructor(private readonly users: UserRepository) {}
  handle({ param }: Call): unknown {
    const id = param('id');
    return { id, name: this.users.get(id) };
  }
}

// users/require-user.ts: only signed-in callers may create users.
export class RequireUser implements Interceptor {
  intercept(call: Call, next: RequestHandler): unknown {
    if (!call.headers.has('x-user')) throw new HttpError(401);
    return next.handle(call);
  }
}

// users/module.ts: the wiring, and the only place that names lifetimes.
// A plain Module: nothing here depends on Express.
export const users: Module = (app) => {
  app.container
    .class(UserRepository)
    .factory(
      CreateUserHandler,
      (r) => new CreateUserHandler(r.get(UserRepository)),
    )
    .factory(GetUserHandler, (r) => new GetUserHandler(r.get(UserRepository)))
    .class(RequireUser);
  app.exception(UserNotFoundError, 404).group('/users', (group) => {
    group
      .post('/', service(CreateUserHandler), {
        intercept: [service(RequireUser)],
      })
      .get('/:id', service(GetUserHandler));
  });
};

// users/users.test.ts: the whole feature, through a real engine.
const app = new Application(new ExpressEngine()).install(users);
// A test double in place of the module's repository.
app.container.class(UserRepository, UserRepository, { override: true });
const client = await testClient(app);
try {
  console.log((await client.post('/users', { json: { name: 'Ada' } })).status); // 401
  const created = await client.post('/users', {
    json: { name: 'Ada' },
    headers: { 'x-user': 'admin' },
  });
  console.log(created.status, created.headers.get('location')); // 201 /users/1
  console.log(await (await client.get('/users/1')).json()); // { id: '1', name: 'Ada' }
  console.log((await client.get('/users/2')).status); // 404
} finally {
  await client.close();
}
```

In a real test, `{ override: true }` replaces what `install(users)` registered with a test double, such as an in-memory
`UserRepository` in place of one backed by a database.

## Where to go from here

- [Handlers as services](handlers.md) explains why these handlers are singletons, and when to choose another lifetime.
- [Handling errors](errors.md) covers `exception` and `HttpError`.
- [Testing](testing.md) covers `testClient`, the in-memory `TestEngine`, and unit tests with `testCall`.
