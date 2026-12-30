# Coding agents

> **Packages:** every `@kiotajs` package

This page is for coding agents, such as Claude Code, Codex or Cursor, and for whoever sets one up. Agents have seen
little kiota code, and some of what they have seen uses an API that has changed since. So have them read this
documentation first.

## Set up a project

Put these lines in the `AGENTS.md` at the root of your application, or in the file your agent reads instead, such as
`CLAUDE.md`:

```md
## kiota

This application is built with kiota (the `@kiotajs/*` packages). Its API is probably not what you remember, so don't
write it from memory:

- Before you write or change kiota code, read https://kiotajs.github.io/kiota/agents.md. It has the rules, the common
  mistakes, and which page to read for each task.
- https://github.com/kiotajs/kiota/tree/main/examples/library is a whole application to take patterns from.
- When you are done, run the type checker and the tests. kiota finds many mistakes in the types, and others as the
  application starts, so have a test that starts it.
```

The website has every page as Markdown too, at its address with `.md`, and
[`llms.txt`](https://kiotajs.github.io/kiota/llms.txt) lists them. It describes the latest release. If your application
stays on an older one, use the pages of its tag on GitHub in those lines, such as
`https://github.com/kiotajs/kiota/tree/@kiotajs/core@0.15.0/docs`.

The rest of this page is the guide those lines point to. We [measured what it
changes](https://github.com/kiotajs/kiota/blob/main/benchmarks/agents/README.md): agents built working applications with
and without it, and with it they laid them out as these docs do.

## A feature, the usual way

A feature is a module: a plain class with the rules, the schemas, the routes, and the errors mapped to a status. There are
no decorators, controllers or middleware functions.

```ts
import { z } from 'zod';
import {
  Application,
  HttpError,
  Token,
  inject,
  reply,
  type InterceptorFunction,
  type Module,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

// The rules. They know nothing of HTTP, and throw errors of their own.
class TitleTakenError extends Error {}

class Notes {
  readonly #notes: { id: number; author: string; title: string }[] = [];
  add(author: string, title: string) {
    if (this.#notes.some((note) => note.title === title)) {
      throw new TitleTakenError(`There is a note called ${title}`);
    }
    const note = { id: this.#notes.length + 1, author, title };
    this.#notes.push(note);
    return note;
  }
  find(id: number) {
    return this.#notes.find((note) => note.id === id);
  }
}

// What an interceptor finds out about a request goes in the request's scope.
const CurrentUser = new Token<string>('CurrentUser');
const signedIn: InterceptorFunction = (call, next) => {
  const user = call.headers.get('x-user');
  if (user === null) throw new HttpError(401);
  call.scope.value(CurrentUser, user);
  return next.handle(call);
};

const NewNote = z.object({ title: z.string().min(1) });
const Note = z.object({ id: z.int(), author: z.string(), title: z.string() });

const notes: Module = (app) => {
  app.container.class(Notes); // a singleton
  app.group('/notes', (group) => {
    group
      .intercept(signedIn)
      .declareScopeValue(CurrentUser)
      .exception(TitleTakenError, 409)
      .post(
        '/',
        { body: NewNote, responses: { 201: Note } },
        inject([Notes, CurrentUser], (notes, user, { input }) =>
          reply(201, notes.add(user, input.body.title)),
        ),
      )
      .get(
        '/:id',
        {
          params: z.object({ id: z.coerce.number().int() }),
          responses: { 200: Note, 404: {} },
        },
        inject([Notes], (notes, { input }) => {
          const note = notes.find(input.params.id);
          if (note === undefined) throw new HttpError(404);
          return note;
        }),
      );
  });
};

// A test starts the whole application in memory.
const engine = new TestEngine();
const app = new Application(engine).install(notes);
try {
  await app.start();
  const headers = { 'x-user': 'ada' };
  const added = await engine.post('/notes', { headers, body: { title: 'a' } });
  console.log(added.status, added.body); // 201 { id: 1, author: 'ada', title: 'a' }
  console.log((await engine.get('/notes/1')).status); // 401
  console.log((await engine.get('/notes/x', { headers })).status); // 400
} finally {
  await app.stop();
}
```

## Rules

1. **What a handler returns is the response.** Use `reply(status, body?, headers?)` for a status or headers, and return
   nothing for a `204`. There is no `res`.
2. **Declare input as schemas** in the route's options, and read `call.input.params`, `call.input.query` and
   `call.input.body`. A `400` is answered for you. `call.params` and `call.query` are strings.
3. **Declare `responses` with schemas.** The handler must fit them to compile, and fields they don't list are dropped
   before the body is sent. A plain value is sent with `200`, so for a route that documents `201`, return
   `reply(201, body)`.
4. **Take services by name**: `inject([Books, Clock], (books, clock, call) => ...)` for a function, or a class
   registered with its keys, `app.container.class(Handler, [Books, Clock])`, and passed as `service(Handler)`. The call
   comes last.
5. **Throw to fail**: an `HttpError(status, detail?)` in HTTP code, and an error class of your own in a service, mapped
   once with `app.exception(ErrorClass, status)`. Don't catch errors in a handler only to choose a status.
6. **Pick the lifetime.** A singleton is the default. What belongs to one request, such as the user or a transaction, is
   `scoped`, and so is every service that takes it.
7. **Read settings with a `ConfigKey`** and `app.config(key)`, not `process.env` in a service. Tests pass their own as the
   `config` option.
8. **Close what you open**: the `dispose` option of a registration for a resource, and `app.onStopped` for a job.
9. **Export a `createApp(options?: ApplicationOptions)`** that doesn't start the application, so that tests start it
   themselves.

## Common mistakes

| Instead of                                         | Write                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `app.post(path, handler, options)`                 | `app.post(path, options, handler)`: the options go before the handler.                                                 |
| `app.use(...)`, or `(req, res, next) => ...`       | `app.intercept((call, next) => next.handle(call))`. `next` is an object, and its result is the response, so return it. |
| `call.body`, `call.request`, `call.response`       | `call.input.body`, or `call.readBody(schema)` in an interceptor. `call.setHeader` adds a header to any response.       |
| `container.register(...)`, or a class with no keys | `container.class(Service, [Dependency])`: one key for each constructor parameter, in order.                            |
| An interface or a string as a key                  | `new Token<Clock>('Clock')`, exported once and imported wherever it is used.                                           |
| A singleton that takes the user or a transaction   | `{ lifetime: 'scoped' }` on it. `start` fails otherwise.                                                               |
| `scope.value(CurrentUser, ...)` alone              | `declareScopeValue(CurrentUser)` too, where you add the interceptor, or `start` refuses the routes that take it.       |
| `async (app) => { ... }` as a module               | A function that isn't `async`. Wait for things in `app.onStart`.                                                       |
| `/users/:id` before `/users/me`                    | The more specific route first: a route that never runs is refused.                                                     |
| `z.number()` in a `params` or `query` schema       | `z.coerce.number()`. For a list in the query, `z.preprocess(toList, z.array(...))`.                                    |
| `z.date()` in a route's schema                     | `z.iso.datetime()`. A handler may return a `Date` for it: it is sent as that string.                                   |
| `constructor(private readonly books: Books)`       | Only where the code is compiled. When Node.js runs the TypeScript as it is, declare a field and assign it.             |
| `client.post(path, { body: value })`               | `{ json: value }`, which `testClient` and `TestEngine` both take.                                                      |
| Expecting a `500` from `TestEngine`                | It rejects with an error that nothing answered, so that a test shows it. `testClient` gets the `500`.                  |
| Registering a test's fake as it is                 | `app.container.value(Clock, fake, { override: true })`, before the application starts.                                 |
| Reading or checking `X-Forwarded-For` yourself     | `call.client`, with the proxies in the `trustProxy` option.                                                            |

## Which page to read

Read the pages for your task whole: their examples are all run by kiota's tests, so they
work as they are.

| To do this                                              | Read                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Start a project, or lay one out                         | [Creating a project](getting-started.md), [How kiota works](concepts.md)           |
| Add routes and groups                                   | [Routing](routing.md), [Modules](modules.md)                                       |
| Check input, read a raw body, find the client           | [Requests](requests.md)                                                            |
| Send a status, headers, files or streams                | [Responses](responses.md)                                                          |
| Answer errors                                           | [Handling errors](errors.md)                                                       |
| Sign users in, or wrap many routes                      | [Interceptors](interceptors.md)                                                    |
| Register services, and choose their lifetime            | [Registering services](di/registration.md), [Resolving services](di/resolution.md) |
| Use one transaction in several services, CORS, webhooks | [Recipes](recipes.md)                                                              |
| Take file uploads, or measure requests by route         | [Recipes](recipes.md)                                                              |
| Read settings                                           | [Configuration](configuration.md)                                                  |
| Run something at start or stop, or stream events        | [Lifecycle](lifecycle.md)                                                          |
| Write tests                                             | [Testing](testing.md)                                                              |
| Describe the API                                        | [OpenAPI](openapi.md)                                                              |
| Look up a signature or an option                        | [Application API](reference.md), [Container API](di/reference.md)                  |
| Use Express or Fastify                                  | [Express](express.md), [Fastify](fastify.md)                                       |
| Understand an error at start                            | [Building and errors](di/building.md)                                              |

[The library example](../examples/library/README.md) shows most of this in one application.

## Check your work

1. Run the type checker (`npx tsc --noEmit`). Wrong dependencies, parameter names and response bodies don't compile, so
   don't silence an error with a cast or `any`: it usually names the mistake.
2. Run a test that starts the application, on a `TestEngine` or with `testClient`. `start` checks the settings, every
   service a route names, the lifetimes and the scope values, and its error says what is missing and where it was
   registered.
3. Test the failures too: a `400`, a `401`, and each error you mapped.
