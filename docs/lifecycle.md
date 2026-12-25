# Lifecycle

> **Package:** `@kiotajs/core`

An application is configured, then started once, then stopped. This page covers what each stage does, how to shut
down gracefully, and the hooks a module can run along the way.

## Stages

1. **Configuring.** `install`, `route`, `group`, `intercept`, `exception`, `onResponse`, `config`,
   `declareScopeValue`, `onStart`, `onReady`, `onStopping` and `onStopped` are allowed only now;
   afterwards they throw `ApplicationError`.
2. **`start(options?)`** reads the [configuration](configuration.md), builds the container (every singleton,
   see [building at startup](di/building.md#building-at-startup), and the scoped services too with
   [`buildScoped`](#build-scoped-services-at-start)), checks that every handler and interceptor service is registered,
   hands the routes to the engine (which refuses a path it can't serve), runs the start hooks, starts the engine, logs
   the address (`Listening on http://...`) and runs the ready hooks. It resolves to the address the engine listens on.
   If any step fails, the app stops and `start` rethrows, so a bad config, a bad path or a taken port fails at boot, not
   on the first request.
3. **`stop(options?)`** runs the stopping hooks, aborts `app.stopSignal`, stops the engine, which stops
   accepting connections, lets requests in flight finish and closes keep-alive connections as their requests end, runs
   the stopped hooks, then disposes the container. It is safe to call more than once, and during `start`, which it waits for. `app[Symbol.asyncDispose]()`
   calls it too, so `await using app = ...` stops the app where the runtime has `await using` (Node.js 24 and later).

## Graceful shutdown

`stop` waits up to 10 seconds for requests in flight. Set another limit with the app's `stopTimeout` option or
`stop({ timeout })`, in milliseconds, or `Infinity` to wait as long as they take. When it runs out, the engine
closes the connections still open, and `stop` goes on. Handlers of
those requests may still be running when the container is disposed, so their services can fail with `DisposedError`;
their clients have lost the response either way. A process manager usually kills the process some seconds after
`SIGTERM`, so pick a timeout below that. `stopTimeout` also limits the cleanup after a failed `start`.

```ts no-run
import { Application } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const app = new Application(new ExpressEngine(), { stopTimeout: 20_000 });
// ...install modules...
await app.start({ port: 3000 });

process.once('SIGTERM', () => {
  // Waits up to 20 seconds for requests in flight, then closes their connections.
  void app.stop();
});
```

### Long responses

A stream of events or a long poll doesn't end by itself, so it holds `stop` until the timeout. `app.stopSignal` is an
`AbortSignal` that aborts as the engine begins to wait, after the `onStopping` hooks: end such a response then. Services
and handler classes get the same signal from the container, under `StopSignal`.

```ts
import { Application } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine);

async function* ticks(signal: AbortSignal): AsyncGenerator<string> {
  for (let n = 1; !signal.aborted; n += 1) {
    yield `data: ${String(n)}\n\n`;
    // Until the next event is due, or the signal aborts.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 60_000);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

app.get(
  '/events',
  ({ signal }) =>
    // Ends when the client goes away or the app stops.
    ReadableStream.from(ticks(AbortSignal.any([signal, app.stopSignal]))),
  { responses: { 200: { contentType: 'text/event-stream' } } },
);

await app.start();
const events = engine.get('/events');
setTimeout(() => void app.stop(), 20);
console.log((await events).body); // data: 1
```

Work that takes the signal, such as `fetch(url, { signal: app.stopSignal })`, rejects with its `reason`, an `HttpError`
`503`, which answers the request.

## Build scoped services at start

`start` builds every singleton, but scoped services only exist inside a request, so a broken scoped factory fails on the
first request that needs it. Services that join a [unit of work](recipes.md#one-transaction-across-several-services) or
take the signed-in user are scoped, so the more an app relies on them, the less `start` checks. Turn on
`buildScoped` to build each scoped service once as the app starts, in a throwaway scope disposed right after:

```ts
import { Application, Token, ContainerBuildError } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

interface User {
  readonly name: string;
}
const CurrentUser = new Token<User>('CurrentUser');
const Avatars = new Token<unknown>('Avatars');

class Profile {
  constructor(
    readonly user: User,
    readonly avatars: unknown,
  ) {}
}

const app = new Application(new TestEngine(), { buildScoped: true })
  // An interceptor puts the user in each request's scope (see Interceptors).
  .declareScopeValue(CurrentUser);
app.container.factory(
  Profile,
  (r) => new Profile(r.get(CurrentUser), r.get(Avatars)),
  { lifetime: 'scoped' },
);

try {
  await app.start();
} catch (error) {
  if (!(error instanceof ContainerBuildError)) throw error;
  console.log(error.message.split('\n')[1]);
  // - Profile: No service is registered for Token(Avatars) (while resolving Profile).
}
```

No request exists yet, so the engine's request and response, and each key named with `app.declareScopeValue(key)`, get
a stand-in. A service that only stores a stand-in is checked; one that reads it while it is built (a header, say) is
skipped, since only a real request can build it. Without `declareScopeValue`, a key that an interceptor puts in the
scope looks unregistered, and is reported. Declare it in the module that adds the interceptor, which knows the key.

Building a scoped service runs its factory, and disposing the throwaway scope runs its dispose hook, so this is opt-in:
turn it on when those are cheap and free of side effects, or only in tests. See
[building scoped services](di/building.md#building-scoped-services) for the details.

## Lifecycle hooks

A module can run code as the app starts and stops:

- `app.onStart(hook)` runs once the [configuration](configuration.md) is read, the container built and the routes
  handed to the engine, and before the engine listens, so no request arrives until it is done: warm a cache, run
  migrations, start a background job, or set the engine up from configuration, such as Express middleware whose
  options come from config ([CORS origins](recipes.md#origins-from-configuration), say; `ExpressEngine` adds the
  routes as it starts listening, so that middleware still runs first; Express error handlers, which must come after the
  routes, go in `onReady`) or a Fastify plugin. Hooks run in the order they were added and may
  be async. If one throws, the app doesn't start.
- `app.onStopped(hook)` runs when the app stops, after the engine has stopped (no request is running) and before the
  container is disposed (services still work): stop the job, flush a buffer. Hooks run in reverse order, so the last one
  started stops first. One that throws doesn't stop the others or the disposal; `stop` rethrows its error.
- `app.onReady(hook)` runs once the engine listens, with its address (`{ host, port, url }`): register with service
  discovery, mark the app ready. Requests may already be arriving. Hooks run in the order they were added; if one
  throws, the app stops and `start` rejects. To stop the app from a start or ready hook, throw: `stop` rejects there,
  since it would wait for the hook that called it.
- `app.onStopping(hook)` runs first thing when a listening app stops, before the engine stops, so requests are still
  served: mark the app not ready and give load balancers time to notice before the engine stops taking connections.
  Hooks run in reverse order; one that throws doesn't stop the shutdown, and `stop` rethrows its error. A retried
  `stop` doesn't run them again.

Don't wait for `app.stop()` in a stopping or stopped hook: it waits for the hook, so it rejects there. Nor in a request's
handler, where it waits for that very request to finish: call it without `await`.

```ts
import { Application, type Module } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

class Metrics {
  readonly counts: number[] = [];
  #timer: NodeJS.Timeout | undefined;
  start(): void {
    this.#timer = setInterval(() => this.counts.push(Date.now()), 1000);
  }
  stop(): void {
    clearInterval(this.#timer);
  }
}

const metrics: Module = (app) => {
  app.container.class(Metrics);
  app.onStart(() => {
    app.container.get(Metrics).start();
  });
  app.onStopped(() => {
    app.container.get(Metrics).stop();
  });
};

const app = new Application(new ExpressEngine()).install(metrics);
await app.start();
await app.stop(); // clears the timer, then disposes the container
```

A readiness check is the usual pair of `onReady` and `onStopping`. Under Kubernetes, say, a pod that gets `SIGTERM`
keeps receiving traffic for a few seconds until the endpoints update: failing the check and waiting before the engine
stops avoids refused connections.

```ts no-run
import { Application, reply, type Module } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';

const readiness: Module = (app) => {
  let ready = false;
  app.get('/ready', () =>
    ready ? { status: 'ready' } : reply(503, { status: 'not ready' }),
  );
  app.onReady(({ port }) => {
    ready = true;
    app.log.info(`Ready on port ${String(port)}`);
  });
  app.onStopping(async () => {
    ready = false;
    // Still serving: wait for the load balancer to stop sending traffic.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  });
};

const app = new Application(new ExpressEngine()).install(readiness);
await app.start({ port: 3000 });
process.once('SIGTERM', () => void app.stop());
```

Use stopped hooks for work tied to the app running. To close a resource, give its registration a `dispose` hook instead:
the container closes it whether or not the app started.

## Details

- The container is not locked after `start`: a service registered later works, but `start` never checked it, so
  register everything in modules.
- If `start` fails, the app stops: it disposes the singletons built so far, and runs the stopped hooks if `start` got as
  far as the start hooks (so write stopped hooks to cope with a job that never started).
- `stop` disposes the container's open scopes first, then its singletons, newest first.
- If the engine fails to stop, `stop` rejects and leaves the container open, since requests may still be using it; call
  `stop` again to retry.
- When `stop` is called more than once, the first call's options apply. Called before `start`, it disposes the
  container, and `start` can't be called afterwards.
