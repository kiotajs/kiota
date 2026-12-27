<a href="https://kiotajs.github.io/kiota/"><img src="https://raw.githubusercontent.com/kiotajs/kiota/main/website/public/logo.svg" width="96" alt="An egg in a nest, the kiota logo"></a>

# @kiotajs/core

A typed dependency injection container and HTTP application core for Node.js, with no dependencies.

```sh
npm install @kiotajs/core
```

The container works on its own, and `NodeEngine` serves an application with Node.js alone. To serve it with a web
framework, add [`@kiotajs/express`](https://www.npmjs.com/package/@kiotajs/express) or
[`@kiotajs/fastify`](https://www.npmjs.com/package/@kiotajs/fastify), and for tests,
[`@kiotajs/testing`](https://www.npmjs.com/package/@kiotajs/testing):

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @kiotajs/testing
```

## Example

```ts
import { Container } from '@kiotajs/core';

class Database {
  query(sql: string): string[] {
    return [sql];
  }
}

class RequestContext {
  readonly id = crypto.randomUUID();
}

const container = new Container()
  .class(Database)
  .class(RequestContext, { lifetime: 'scoped' });

const scope = container.createScope();
try {
  console.log(scope.get(RequestContext) === scope.get(RequestContext)); // true: one per scope
  console.log(scope.get(Database) === container.get(Database)); // true: one per container
} finally {
  await scope.dispose();
}
```

An application, served with the HTTP server of Node.js:

```ts no-run
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';

const app = new Application(new NodeEngine()).get('/hello', () => 'Hello!');
await app.start({ port: 3000 });
```

## What it has

- **`Container`** with typed keys, singleton, scoped and transient lifetimes, async factories, ordered disposal, startup
  validation, and errors that say where each service was registered.
- **`Application`**, which gives each request its own scope and is served by any `HttpEngine`:
  - routes with path parameters, and groups under a prefix;
  - handlers and interceptors as plain functions, or as classes resolved from the container;
  - modules that bundle services, routes and settings into a feature;
  - request bodies, path parameters and query strings checked with any [Standard Schema](https://standardschema.dev)
    library or a plain function, declared in a route's options (the body can be read in the handler too);
  - documentation in route options (`summary`, `tags`, `responses`...), listed with input schemas by `app.routes()`
    for tools such as [`@kiotajs/openapi`](https://www.npmjs.com/package/@kiotajs/openapi);
  - errors as Problem Details, with `HttpError` and `app.exception`;
  - typed, validated configuration from the environment or settings files, with `app.config` and `readConfig`;
  - a logger, lifecycle hooks, and a graceful `stop`.
- **`NodeEngine`**, in `@kiotajs/core/node`, which serves an application with the HTTP server of Node.js.
- **For engine authors**, `@kiotajs/core/engine`: the `HttpEngine` interface. An engine moves requests and responses
  between a server and the application, which decides what they mean, so an application behaves the same on each.

## Documentation

- [The documentation](https://kiotajs.github.io/kiota/), starting with [Creating a
  project](https://kiotajs.github.io/kiota/getting-started)
- [Dependency injection](https://kiotajs.github.io/kiota/di/)
- [Writing an engine](https://kiotajs.github.io/kiota/engines) and the [API
  reference](https://kiotajs.github.io/kiota/reference)
- [Coding agents](https://kiotajs.github.io/kiota/agents): the guide an agent reads before it writes kiota code

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
