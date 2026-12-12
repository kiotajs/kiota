# @kiotajs/express

Serves a [kiota](https://github.com/kiotajs/kiota) application with Express 5.3 or later.

```sh
npm install @kiotajs/core @kiotajs/express express
npm install --save-dev @types/express # for TypeScript
```

```ts no-run
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const app = new Application(new ExpressEngine()).get('/hello', () => 'Hello!');
await app.start({ port: 3000 });
```

See [Express engine](https://github.com/kiotajs/kiota/blob/main/docs/express.md) in the documentation.

## Status

ESM only, Node.js 22.13 or later. kiota is before 1.0: a minor release may still change the API, and each one says how
in its changelog.
