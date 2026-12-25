# Logging

> **Package:** `@kiotajs/core`

An app has a logger, `app.log`: an object with `trace`, `debug`, `info`, `warn` and `error`, from the most detailed
level to the most severe, each taking a message and any data. The app logs the address it listens on and the errors an
[exception handler](errors.md#exception-handlers) answered with a server error status (`5xx`), such as with
`app.exception(Error, 500)`, and its engine logs the errors no one else can answer: for Express and Fastify, one no error handler
answered (the client got a `500`) and one after the response was complete, such as a scoped service failing to dispose.
The container holds the logger under the `Log` key, so services can depend on it.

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
app.container.class(Orders, [RequestLog], { lifetime: 'scoped' });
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

At `trace`, the app also says what it does:

- **For each request:** which route matched (or that none did), what happened to an error (passed to its exception
  handler, answered by an `HttpError`'s own response, or left to the engine), and the status it answered with and how
  long it took. Each line starts with the request's method and path.
- **Starting and stopping:** reading the configuration, building the container, each route handed to the engine
  and its interceptor count, the start, ready, stopping and stopped hooks run, stopping the engine and disposing the
  container.

```text
GET /users/0: matched route GET /users/:id
GET /users/0: NotFound passed to its exception handler
GET /users/0: responded 404 in 0.4ms
```

The lines name errors but never include request bodies, headers or query strings; the error itself goes along as data.

Tracing is off by default: `consoleLogger()` writes from `debug` up. Turn it on with
`consoleLogger({ level: 'trace' })`, or by passing a logger whose trace level is on. Before it builds a trace line, the app asks the logger's
`isLevelEnabled('trace')`, so when tracing is off a request costs one call and nothing is formatted. A logger without
`isLevelEnabled` counts as having every level on, so a wrapper around a library should pass it through, bound to the
library's logger (`isLevelEnabled: (level) => pino.isLevelEnabled(level)`), or drop `trace` cheaply. If the logger
throws while tracing, the app carries on: a trace line is never worth failing a request or a stop for. `consoleLogger`
sends `trace` to `console.debug`, because `console.trace` prints a stack trace rather than a log line; for the same
reason, `console` itself is not a good logger to pass.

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
app.container.class(Mailer, [Log]);
await app.start({ port: 3000 });
app.container.get(Mailer).send('ada@example.com');
await app.stop();
console.log(lines); // [ 'info Listening on http://127.0.0.1:3000', 'info Mail to ada@example.com' ]
```

### pino

[pino](https://getpino.io) takes a line's fields before its message, and kiota after it, so it needs a small adapter:
`pinoLogger` below merges each call's data into one object, with an `Error` under `err`, which pino writes with its
stack, and anything that isn't an object in a list under `data`.

`call.log` reaches only the code that is given it. For the lines of a singleton, which logs through `Log`, keep the
request's fields in an `AsyncLocalStorage` and have pino's `mixin` add them to every line written while the request
runs. Add them with `call.addLogFields` as well: the lines the app writes once the interceptors are done, such as a
failure's, come from outside the storage. The mixin leaves out what the logger has already, or the line would have the
field twice.

```ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { pino, type Logger as Pino } from 'pino';
import {
  Application,
  Log,
  inject,
  type LogFields,
  type LogLevel,
  type Logger,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

/** kiota's `Logger` over pino. */
function pinoLogger(log: Pino): Logger {
  const to =
    (level: LogLevel) =>
    (message: string, ...data: unknown[]): void => {
      const fields: Record<string, unknown> = {};
      const other: unknown[] = [];
      for (const item of data) {
        if (item instanceof Error) fields.err = item;
        else if (typeof item === 'object' && !Array.isArray(item)) {
          Object.assign(fields, item);
        } else other.push(item);
      }
      if (other.length > 0) fields.data = other;
      log[level](fields, message);
    };
  return {
    trace: to('trace'),
    debug: to('debug'),
    info: to('info'),
    warn: to('warn'),
    error: to('error'),
    isLevelEnabled: (level) => log.isLevelEnabled(level),
    child: (fields) => pinoLogger(log.child(fields)),
  };
}

const context = new AsyncLocalStorage<LogFields>();

const lines: string[] = [];
const log = pino(
  {
    level: 'info',
    mixin(_fields, _level, logger) {
      const bound = logger.bindings();
      return Object.fromEntries(
        Object.entries(context.getStore() ?? {}).filter(
          ([name]) => !(name in bound),
        ),
      );
    },
  },
  // Only to show the lines here: without it, pino writes to stdout.
  { write: (line: string) => void lines.push(line) },
);

class Mailer {
  readonly #log: Logger;
  constructor(log: Logger) {
    this.#log = log;
  }
  send(to: string): void {
    this.#log.info('Mail sent', { to });
  }
}

const engine = new TestEngine();
const app = new Application(engine, { log: pinoLogger(log) })
  .intercept((call, next) => {
    const fields = { requestId: call.headers.get('x-request-id') };
    call.addLogFields(fields);
    return context.run(fields, () => next.handle(call));
  })
  .post(
    '/mails',
    inject([Mailer], (mailer, call) => {
      mailer.send('ada@example.com');
      call.log.info('Done');
    }),
  );
app.container.class(Mailer, [Log]);
try {
  await app.start();
  await engine.post('/mails', { headers: { 'x-request-id': 'abc-1' } });
  console.log(lines.slice(-2));
  // [ '{"level":30,...,"requestId":"abc-1","to":"ada@example.com","msg":"Mail sent"}',
  //   '{"level":30,...,"requestId":"abc-1","msg":"Done"}' ]
} finally {
  await app.stop();
}
```

Work that has no request, such as a job, can run in `context.run({ jobId }, ...)` the same way.
