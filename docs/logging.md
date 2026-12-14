# Logging

> **Package:** `@kiotajs/core`

An app has a logger, `app.log`: an object with `trace`, `debug`, `info`, `warn` and `error`, from the most detailed
level to the most severe, each taking a message and any data.
The app logs the address it listens on and the errors an [exception handler](errors.md#exception-handlers) answered with a
server error status (`5xx`), such as with `app.exception(Error, 500)`, and its engine logs the errors no one else can
answer: for Express, one no error
handler answered (the client got a `500`) and one after the response was complete, such as a scoped service failing to
dispose. The container holds the logger under the `Log` key, so services can depend on it.

It defaults to `consoleLogger()`, which writes to `console`, in tests too, so a request that fails with a `500` says
why. Pass `log` to `new Application` to use another: a [`testLogger()`](testing.md#checking-the-log) in tests, to keep
them quiet and check what was logged, or an object wrapping a logging library. Most libraries, such as pino, have a
`trace` level; in one that doesn't, map it to the closest level below `debug`, or drop it.

## A logger per request

Each request has its own logger, `call.log`: the app's, with the fields added by `call.addLogFields(fields)` on every
line, such as `{ requestId: 'abc' }` from an interceptor. The app writes its own lines about the request there too, its
trace lines and the failure of one answered with a `5xx`, so they carry the same fields. Scoped services get the same
logger from the request's scope under `RequestLog`; a singleton, which outlives requests, can't depend on it, and
`start` says so.

```ts
import { Application, RequestLog, type Logger } from '@kiotajs/core';
import { TestEngine, testLogger } from '@kiotajs/testing';

class Orders {
  constructor(private readonly log: Logger) {}
  place(): number {
    this.log.info('Order placed');
    return 1;
  }
}

const log = testLogger();
const engine = new TestEngine();
const app = new Application(engine, { log })
  .intercept((call, next) => {
    call.addLogFields({ user: call.headers.get('x-user') });
    return next.handle(call);
  })
  .post('/orders', ({ scope }) => ({ id: scope.get(Orders).place() }));
app.container.factory(Orders, (r) => new Orders(r.get(RequestLog)), {
  lifetime: 'scoped',
});
try {
  await app.start();
  await engine.post('/orders', { headers: { 'x-user': 'ada' } });
  console.log(log.entries.at(-1)); // { level: 'info', message: 'Order placed', data: [ { user: 'ada' } ] }
} finally {
  await app.stop();
}
```

The fields go through the logger's `child(fields)` when it has one, as pino's does, so they become the library's own
fields; otherwise they are passed as the last data of each call, after the message's own, as above. `withLogFields(log,
fields)` does the same for any logger. Adding a field again replaces it, and lines written before a field was added
don't have it. Errors the engine reports itself, such as one no handler answered, go to the app's logger, without the
fields.

## Tracing

At `trace`, the app also says what it does, in the spirit of Ktor's routing and status-page traces:

- **For each request:** which route matched (or that none did), what happened to an error (passed to its exception
  handler, answered by an `HttpError`'s own response, or left to the engine), and the status it answered with and how
  long it took. Each line starts with the request's method and path.
- **Starting and stopping:** reading the configuration, validating the container, each route handed to the engine
  and its interceptor count, the start, ready, stopping and stop hooks run, stopping the engine and disposing the
  container.

```text
GET /users/0: matched route GET /users/:id
GET /users/0: NotFound passed to its exception handler
GET /users/0: responded 404 in 0.4ms
```

The lines name errors but never include request bodies, headers or query strings; the error itself goes along as data.

Tracing is off by default: `consoleLogger()` writes from `debug` up. Turn it on with `consoleLogger({ level: 'trace' })`,
or by passing a logger whose trace level is on. Before it builds a trace line, the app asks the logger's
`isLevelEnabled('trace')`, so when tracing is off a request costs one call and nothing is formatted. A logger without
`isLevelEnabled` counts as having every level on, so a wrapper around a library should pass it through, bound to the
library's logger (`isLevelEnabled: (level) => pino.isLevelEnabled(level)`), or drop `trace` cheaply. If the logger
throws while tracing, the app carries on: a trace line is never worth failing a request or a stop for. `consoleLogger` sends `trace` to `console.debug`, because `console.trace` prints a
stack trace rather than a log line; for the same reason, `console` itself is not a good logger to pass.

## Your own logger

```ts
import { Application, Log, type Logger } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const lines: string[] = [];
const log: Logger = {
  trace: () => undefined,
  debug: (message) => lines.push(`debug ${message}`),
  info: (message) => lines.push(`info ${message}`),
  warn: (message) => lines.push(`warn ${message}`),
  error: (message, ...data) =>
    lines.push(`error ${message} ${String(data[0])}`),
};

class Mailer {
  constructor(private readonly log: Logger) {}
  send(to: string): void {
    this.log.info(`Mail to ${to}`);
  }
}

const app = new Application(new TestEngine(), { log });
app.container.factory(Mailer, (r) => new Mailer(r.get(Log)));
await app.start({ port: 3000 });
app.container.get(Mailer).send('ada@example.com');
await app.stop();
console.log(lines); // [ 'info Listening on http://127.0.0.1:3000', 'info Mail to ada@example.com' ]
```
