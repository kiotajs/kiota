# Creating a project

> **Packages:** `@kiotajs/core`, `@kiotajs/express`, `@kiotajs/testing`

This page creates a small kiota application from an empty folder: it answers `GET /` and `GET /hello/:name`, runs on
Express, and has a test. It takes a few minutes.

## Prerequisites

- Node.js 22.13 or later. From 22.18, Node.js runs TypeScript files directly, which this page uses; on 22.13 to 22.17,
  add `--experimental-strip-types` to the `node` commands.
- npm, pnpm or another package manager. The commands below use npm.

The packages are ESM only, so your project must be too.

## Create the project

Create a folder and a `package.json` for an ES module project:

```sh
mkdir hello-kiota
cd hello-kiota
npm init -y
npm pkg set type=module
```

## Add dependencies

kiota comes as five packages, so an application installs only what it uses:

| Package            | What it has                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `@kiotajs/core`    | The DI container, `Application`, and [`NodeEngine`](node.md), which needs no framework. No dependencies. |
| `@kiotajs/express` | `ExpressEngine`, which serves an application with Express 5 (a peer dependency).                         |
| `@kiotajs/fastify` | `FastifyEngine`, which serves one with [Fastify 5](fastify.md) instead.                                  |
| `@kiotajs/testing` | `testClient`, `testCall` and the in-memory `TestEngine`, for tests.                                      |
| `@kiotajs/openapi` | An [OpenAPI](openapi.md) document from the routes, when the API needs one.                               |

Install the core and the Express engine, then the tools for development:

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @kiotajs/testing typescript @types/node @types/express vitest
```

The `@kiotajs` packages share one version and are released together, so keep them on the same version.

## Configure TypeScript

Add a `tsconfig.json`. kiota needs Node.js module resolution, and `ESNext.Disposable` for the types of
`Symbol.asyncDispose`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023", "ESNext.Disposable"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true
  },
  "include": ["src", "test"]
}
```

`erasableSyntaxOnly` keeps your code to what Node.js can run without compiling it: no `enum`, no `namespace`, and no
constructor parameter properties (`constructor(private readonly users: Users)`). Drop it, and compile with `tsc`, if
you prefer those.

## Write the application

An application is an `Application` with routes, served by an engine. Create `src/app.ts`, which builds the application
without starting it, so that tests can start it their own way:

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

export function createApp() {
  return new Application(new ExpressEngine())
    .get('/', () => 'Hello, kiota!')
    .get('/hello/:name', ({ params }) => ({
      greeting: `Hello, ${params.name}!`,
    }));
}
```

What a handler returns is the response: a string is sent as text, and an object as JSON. `params.name` is the
`:name` path parameter, typed from the route's path, so a misspelled name doesn't compile.

Then `src/main.ts`, which starts it:

```ts no-check
import { createApp } from './app.ts';

const app = createApp();
await app.start({ port: 3000 });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.stop({ timeout: 10_000 }));
}
```

`start` checks the application, then listens. On `Ctrl+C` or `SIGTERM`, `stop` lets the requests in flight finish (for
up to 10 seconds), then closes what the application opened.

## Run the application

```sh
node src/main.ts
```

The application logs the address it listens on. Open <http://localhost:3000/hello/kiota> in a browser, or:

```sh
curl http://localhost:3000/hello/kiota
# {"greeting":"Hello, kiota!"}
```

## Test the application

`testClient` from `@kiotajs/testing` starts the application on a free port and sends it real requests. Create
`test/app.test.ts`:

```ts no-check
import { expect, it } from 'vitest';
import { testClient } from '@kiotajs/testing';
import { createApp } from '../src/app.ts';

it('greets by name', async () => {
  const client = await testClient(createApp());
  try {
    const response = await client.get('/hello/ada');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ greeting: 'Hello, ada!' });
  } finally {
    await client.close();
  }
});
```

`client.close()` stops the application, and `finally` makes sure it runs when an expectation fails. (On Node.js 24 and
later, `await using client = await testClient(...)` does the same; see [Testing](testing.md#stopping-the-app).) Run the
tests with `npx vitest run`.

The same test, inline, as it runs in these pages:

```ts
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine()).get(
  '/hello/:name',
  ({ params }) => ({ greeting: `Hello, ${params.name}!` }),
);

const client = await testClient(app);
try {
  console.log(await (await client.get('/hello/ada')).json()); // { greeting: 'Hello, ada!' }
} finally {
  await client.close();
}
```

## Next steps

- [Application structure](application-structure.md) builds a whole feature: a repository, handlers as services, an
  interceptor, error mapping and a test.
- [Routing](routing.md), [Requests](requests.md) and [Responses](responses.md) cover handling requests in depth.
- [Dependency injection](di/README.md) covers the container that holds your services.
