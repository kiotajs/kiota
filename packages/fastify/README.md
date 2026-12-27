<a href="https://kiotajs.github.io/kiota/"><img src="https://raw.githubusercontent.com/kiotajs/kiota/main/website/public/logo.svg" width="96" alt="An egg in a nest, the kiota logo"></a>

# @kiotajs/fastify

Serves a [kiota](https://github.com/kiotajs/kiota) application with Fastify 5.12 or later.

```sh
npm install @kiotajs/core @kiotajs/fastify fastify
```

```ts no-run
import { Application } from '@kiotajs/core';
import { FastifyEngine } from '@kiotajs/fastify';

const app = new Application(new FastifyEngine()).get('/hello', () => 'Hello!');
await app.start({ port: 3000 });
```

See [Fastify engine](https://kiotajs.github.io/kiota/fastify) in the documentation.

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
