# Modules and plugins

> **Package:** `@kiotajs/core`

A `Module` is a function that receives the application (as `ApplicationSetup`, which leaves out `start` and `stop`) and
registers what one feature needs: services in `app.container`, routes and interceptors. `app.install(module)` runs it at
once. There is nothing else to it: no decorators, no module metadata.

A plugin is a module with settings, so it is a function that takes the settings and returns a module. A module typed
`Module` (the default `unknown` request and response) works on any engine; one typed `ExpressModule` can use Express's
request and response types, and the `ExpressEngine` itself as `app.engine`, such as to add Express middleware to
`app.engine.app`.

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
same key follow the container's [conflict policy](di/testing.md#conflict-policy). Pass your own container to use another
policy: `new Application(engine, { container: new Container({ onConflict: 'keep-first' }) })`.

[Application structure](application-structure.md) shows a complete module, with its handlers and test, laid out in
files.
