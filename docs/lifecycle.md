# Lifecycle

> **Package:** `@kiotajs/core`

An application is configured, then started once, then stopped. This page covers what each stage does, how to shut
down gracefully, and the hooks a module can run along the way.

## Stages

1. **Configuring.** `install`, `route`, `group`, `intercept`, `exception`, `onResponse`, `config`,
   `declareScopeValue`, `onStart`, `onReady`, `onStopping` and `onStopped` are allowed only now;
   afterwards they throw `ApplicationError`.
2. **`start(options?)`** reads the [configuration](configuration.md), checks that every key a route, an interceptor or a
   service names is registered, builds the container (every singleton, see [building at
   startup](di/building.md#building-at-startup)), prepares the routes, runs the start hooks, starts the engine, logs the
   address (`Listening on http://...`) and runs the ready hooks. It resolves to the address the engine listens on. If
   any step fails, the app stops and `start` rethrows, so a bad config or a taken port fails at boot, not on the first
   request.
3. **`stop(options?)`** runs the stopping hooks, aborts `app.stopSignal`, stops the engine, which stops accepting
   connections, lets requests in flight finish and closes keep-alive connections as their requests end, runs the stopped
   hooks, then disposes the container. It is safe to call more than once, and during `start`, which it waits for.
   `app[Symbol.asyncDispose]()` calls it too, so `await using app = ...` stops the app where the runtime has
   `await using` (Node.js 24 and later).

## Graceful shutdown

`stop` waits up to 10 seconds for requests in flight. Set another limit with the app's `stopTimeout` option or
`stop({ timeout })`, in milliseconds, or `Infinity` to wait as long as they take. When it runs out, the engine closes
the connections still open, and `stop` goes on. Handlers of those requests may still be running when the container is
disposed, so their services can fail with `DisposedError`; their clients have lost the response either way. A process
manager usually kills the process some seconds after `SIGTERM`, so pick a timeout below that. `stopTimeout` also limits
the cleanup after a failed `start`.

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
and handler classes get the same signal from the container, under `StopSignalKey`.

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
  { responses: { 200: { contentType: 'text/event-stream' } } },
  ({ signal }) =>
    // Ends when the client goes away or the app stops.
    ReadableStream.from(ticks(AbortSignal.any([signal, app.stopSignal]))),
);

await app.start();
const events = engine.get('/events');
setTimeout(() => void app.stop(), 20);
console.log((await events).body); // data: 1
```

Work that takes the signal, such as `fetch(url, { signal: app.stopSignal })`, rejects with its `reason`, an `HttpError`
`503`, which answers the request.

## Lifecycle hooks

A module can run code as the app starts and stops:

- `app.onStart(hook)` runs once the [configuration](configuration.md) is read, the container built and the routes
  prepared, and before the engine listens, so no request arrives until it is done: warm a cache, run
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
