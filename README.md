<div align="center">

<a href="https://kiotajs.github.io/kiota/"><img src="website/public/logo.svg" width="144" alt="An egg in a nest, the kiota logo"></a>

# kiota

_A typed, agent-ready HTTP framework for Node.js.<br>Built for people and coding agents._

[![CI](https://github.com/kiotajs/kiota/actions/workflows/ci.yml/badge.svg)](https://github.com/kiotajs/kiota/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@kiotajs/core?color=a8521a)](https://www.npmjs.com/package/@kiotajs/core) [![License:
MIT](https://img.shields.io/badge/license-MIT-a8521a)](LICENSE)

**[Read the documentation](https://kiotajs.github.io/kiota/)**

</div>

kiota wires your services together with its own dependency injection container and gives each request a scope of its own,
for what belongs to that request alone: a transaction, the current user. Services are plain classes and modules are plain
functions, with no decorators, no reflection metadata and no code generation.

```ts no-run
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const app = new Application(new ExpressEngine()).get(
  '/hello/:name',
  ({ params }) => ({ greeting: `Hello, ${params.name}!` }),
);

await app.start({ port: 3000 });
process.once('SIGTERM', () => void app.stop({ timeout: 10_000 }));
```

What a handler returns is the response.

_Kiota_ is Swahili for nest: each request gets its own, with the services it needs inside.

## Features

- **[Routing](docs/routing.md)** with typed path parameters and groups, refusing a route that an earlier one hides.
- **[Handlers as services](docs/handlers.md):** a function, or a class with its dependencies in its constructor.
- **[Interceptors](docs/interceptors.md)** around every route, a group of routes, or one route.
- **[Typed input](docs/requests.md)**, checked with Zod, Valibot, ArkType or any [Standard
  Schema](https://standardschema.dev) library.
- **[OpenAPI](docs/openapi.md)** 3.1 documents built from the same schemas, so they can't drift from the code.
- **[Errors as Problem Details](docs/errors.md)**, with your own error classes mapped to responses in one place.
- **[Typed configuration](docs/configuration.md)** from the environment or settings files.
- **[Failing at boot](docs/lifecycle.md)**, not on the first request, and a graceful stop.
- **[Testing without a server](docs/testing.md)**, in memory, with any service swapped for a fake.
- **[A dependency injection container](docs/di/README.md)** with typed keys, which also works on its own.
- **[A guide for coding agents](docs/agents.md)**, and every page of the documentation as Markdown.

Serve the application with [Express 5](docs/express.md), [Fastify 5](docs/fastify.md), [Node.js alone](docs/node.md) or
[an engine of your own](docs/engines.md): it behaves the same on each. The core has no dependencies.

## A whole feature

A feature is a module: a service, a handler that uses it, validated input, an error mapped to a status, and a test that
runs it all in memory.

```ts
import { z } from 'zod';
import {
  Application,
  reply,
  service,
  type Call,
  type Module,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

class DuplicateNameError extends Error {}

class Users {
  readonly #names = new Set<string>();
  add(name: string): void {
    if (this.#names.has(name)) throw new DuplicateNameError(`${name} exists`);
    this.#names.add(name);
  }
}

const User = z.object({ name: z.string().min(1) });

class CreateUser {
  constructor(private readonly users: Users) {}
  handle({ input }: Call<{ input: { body: z.infer<typeof User> } }>) {
    this.users.add(input.body.name);
    return reply(201, input.body);
  }
}

const users: Module = (app) => {
  app.container.class(Users).class(CreateUser, [Users]);
  // The handler must fit the schemas, both ways, or this doesn't compile.
  app
    .post(
      '/users',
      { body: User, responses: { 201: User } },
      service(CreateUser),
    )
    .exception(DuplicateNameError, 409);
};

const engine = new TestEngine();
const app = new Application(engine).install(users);
try {
  await app.start();

  console.log((await engine.post('/users', { body: { name: 'Ada' } })).status); // 201
  console.log((await engine.post('/users', { body: { name: 'Ada' } })).body);
  // { type: 'about:blank', title: 'Conflict', status: 409, detail: 'Ada exists' }
  console.log((await engine.post('/users', { body: { name: '' } })).status); // 400
} finally {
  await app.stop();
}
```

## Install

| Package                                | What it has                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`@kiotajs/core`](packages/core)       | The DI container, `Application`, and `NodeEngine`, which serves it with Node.js alone. No dependencies. |
| [`@kiotajs/express`](packages/express) | `ExpressEngine`, which serves an application with Express 5.                                            |
| [`@kiotajs/fastify`](packages/fastify) | `FastifyEngine`, which serves an application with Fastify 5.                                            |
| [`@kiotajs/testing`](packages/testing) | `testClient`, `testCall`, the in-memory `TestEngine`, and `engineChecks`.                               |
| [`@kiotajs/openapi`](packages/openapi) | An OpenAPI 3.1 document built from the routes' schemas, and a module to serve it.                       |

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @kiotajs/testing
```

To serve the application with Fastify, install `@kiotajs/fastify` and `fastify` in place of the Express ones. To serve it
with [Node.js alone](docs/node.md), install neither.

The packages are ESM only and need Node.js 22.13 or later. They share one version and are released together.

### Set up your coding agent

Put this in your application's `AGENTS.md`, or the file your agent reads instead, such as `CLAUDE.md`:

```md
This application is built with kiota (the `@kiotajs/*` packages). Before you write or change kiota code, read
https://kiotajs.github.io/kiota/agents.md. When you are done, run the type checker and the tests.
```

That guide has the rules, the common mistakes, and which page to read for each task.
[`llms.txt`](https://kiotajs.github.io/kiota/llms.txt) lists every page as Markdown.

We gave Claude four applications to build, 16 runs in all, and every one passed tests it hadn't seen. It did so with and
without the guide, which changed how the code was laid out: [the results](benchmarks/agents/README.md) have the details.

## Documentation

The [website](https://kiotajs.github.io/kiota/) has these pages with search, for the latest release:

- [Creating a project](docs/getting-started.md) takes you from an empty folder to a running, tested application.
- [How kiota works](docs/concepts.md) explains the few ideas it is built from, and the path of a request.
- [The library example](examples/library/README.md) is a whole application, with a database, sign-in and tests.
- [The documentation](docs/README.md) covers routing, requests and responses, errors, OpenAPI, configuration, the
  lifecycle, testing, the container and writing an engine. The test suite type-checks its examples and runs them.
- [Coding agents](docs/agents.md) is the guide an agent reads before it writes kiota code.

## When to choose something else

kiota is for applications past a handful of routes: they have services with dependencies, state that belongs to one
request, such as a transaction or the current user, and tests that swap a service for a fake. It has no authentication,
sessions, CORS, compression, static files or templates of its own: use Express middleware or Fastify plugins. Something
else serves you better when you need:

- **A few routes.** Express, Fastify or Hono alone are less to learn, and a container gains you little.
- **The most requests per second.** Fastify alone is built for throughput. kiota's scope, interceptors and schema checks
  run for each request on any engine.
- **Edge runtimes.** Hono runs on them. kiota is built for Node.js.
- **An API that won't change.** Choose a framework past 1.0.

## Status

kiota is young and before 1.0: a minor release may still change the API, and each one says how in its changelog. It
supports Node.js only (its tests also pass on Bun and Deno, which are not supported yet).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setting up the repository, the checks CI runs and where the code lives. To
report a vulnerability, follow [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
