# Logging

> **Package:** `@kiotajs/core`

An app has a logger, `app.log`: an object with `trace`, `debug`, `info`, `warn` and `error`, from the most detailed
level to the most severe, each taking a message, or fields and a message: `log.info({ orderId }, 'Order placed')`. An
error goes under `err`: `log.error({ err: error }, 'Sending the invoice failed')`. The app logs the address it listens on and the errors an
[exception handler](errors.md#exception-handlers) answered with a server error status (`5xx`), such as with
`app.exception(Error, 500)`, and those [nothing answered](errors.md#errors-nothing-answers).
The container holds the logger under the `LoggerKey` key, so services can depend on it.

It defaults to `consoleLogger()`, which writes to `console`, in tests too, so a request that fails with a `500` says
why. Pass `log` to `new Application` to use another: a [`testLogger()`](testing.md#checking-the-log) in tests, to keep
them quiet and check what was logged, [pino](#pino), which fits as it is, or [another library](#another-library).

## A logger per request

Each request has its own logger, `call.log`: the app's, with the fields added by `call.addLogFields(fields)` on every
line, such as `{ requestId: 'abc' }` from an interceptor. The app writes its own lines about the request there too, its
trace lines and the failure of one answered with a `5xx`, so they carry the same fields. Scoped services get the same
logger from the request's scope under `RequestLoggerKey`; a singleton, which outlives requests, can't depend on it, and
`start` says so.

```ts
import { Application, RequestLoggerKey, type Logger } from '@kiotajs/core';
import { TestEngine, testLogger } from '@kiotajs/testing';

class Orders {
  constructor(private readonly log: Logger) {}
  place(): number {
    this.log.info({ items: 3 }, 'Order placed');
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
app.container.class(Orders, [RequestLoggerKey], { lifetime: 'scoped' });
try {
  await app.start();
  await engine.post('/orders', { headers: { 'x-user': 'ada' } });
  console.log(log.entries.at(-1)); // { level: 'info', message: 'Order placed', fields: { user: 'ada', items: 3 } }
} finally {
  await app.stop();
}
```

The fields go through the logger's `child(fields)` when it has one, as pino's does; otherwise they are added to each
line's own, which win. `withLogFields(log, fields)` does the same for any logger. Adding a field again replaces it, and lines written before a field was added
don't have it. An error nothing answered is logged without the fields.

## Tracing

At `trace`, the app also says what it does:

- **For each request:** which route matched (or that none did), what happened to an error (passed to its exception
  handler, answered by an `HttpError`'s own response, or not answered), and the status it answered with and how
  long it took. Each line starts with the request's method and path.
- **Starting and stopping:** reading the configuration, building the container, each route
  and its interceptor count, the start, ready, stopping and stopped hooks run, stopping the engine and disposing the
  container.

```text
GET /users/0: matched route GET /users/:id
GET /users/0: NotFound passed to its exception handler
GET /users/0: responded 404 in 0.4ms
```

The lines name errors but never include request bodies, headers or query strings; the error itself goes along as `err`.

Tracing is off by default: `consoleLogger()` writes from `debug` up. Turn it on with
`consoleLogger({ level: 'trace' })`, or by passing a logger whose trace level is on. Before it builds a trace line, the app asks the logger's
`isLevelEnabled('trace')`, so when tracing is off a request costs one call and nothing is formatted. A logger without
`isLevelEnabled` counts as having every level on, so a wrapper around a library should pass it through, or drop `trace`
cheaply. If the logger
throws while tracing, the app carries on: a trace line is never worth failing a request or a stop for. `consoleLogger`
sends `trace` to `console.debug`, because `console.trace` prints a stack trace rather than a log line; for the same
reason, `console` itself is not a good logger to pass.

## pino

A [pino](https://getpino.io) logger is a `Logger` as it is: its methods take the same arguments, and it writes `err` with
its stack.

```ts
import { pino } from 'pino';
import { Application } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const lines: string[] = [];
// Only to show the lines here: without the second argument, pino writes to stdout.
const log = pino({}, { write: (line: string) => void lines.push(line) });

const engine = new TestEngine();
const app = new Application(engine, { log })
  .exception(Error, 500)
  .get('/orders/:id', (call) => {
    call.addLogFields({ orderId: call.params.id });
    throw new Error('No connection');
  });
try {
  await app.start();
  await engine.get('/orders/7');
  console.log(lines.at(-1));
  // {"level":50,...,"orderId":"7","err":{"type":"Error","message":"No connection","stack":"..."},"msg":"A request failed"}
} finally {
  await app.stop();
}
```

### Fields on the lines of a singleton

`call.log` reaches only the code that is given it. For the lines of a singleton, which logs through `LoggerKey`, keep the
request's fields in an `AsyncLocalStorage` and have pino's `mixin` add them to every line written while the request
runs. Add them with `call.addLogFields` as well: the lines the app writes once the interceptors are done, such as a
failure's, come from outside the storage. The mixin leaves out what the logger has already, or the line would have the
field twice.

```ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { pino } from 'pino';
import {
  Application,
  LoggerKey,
  inject,
  type LogFields,
  type Logger,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const context = new AsyncLocalStorage<LogFields>();

const lines: string[] = [];
const log = pino(
  {
    mixin(_fields, _level, logger) {
      const bound = logger.bindings();
      return Object.fromEntries(
        Object.entries(context.getStore() ?? {}).filter(
          ([name]) => !(name in bound),
        ),
      );
    },
  },
  { write: (line: string) => void lines.push(line) },
);

class Mailer {
  readonly #log: Logger;
  constructor(log: Logger) {
    this.#log = log;
  }
  send(to: string): void {
    this.#log.info({ to }, 'Mail sent');
  }
}

const engine = new TestEngine();
const app = new Application(engine, { log })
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
app.container.class(Mailer, [LoggerKey]);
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

## Another library

For another library, write the five methods over its own. Each is called with a message, or with fields and a message:

```ts
import {
  Application,
  LoggerKey,
  type LogFields,
  type LogLevel,
  type Logger,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const lines: string[] = [];
const write =
  (level: LogLevel) =>
  (...line: [message: string] | [fields: LogFields, message: string]) => {
    const [fields, message] = line.length === 1 ? [{}, line[0]] : line;
    lines.push(`${level} ${message} ${JSON.stringify(fields)}`);
  };
const log: Logger = {
  // This one has no trace level.
  trace: () => undefined,
  debug: write('debug'),
  info: write('info'),
  warn: write('warn'),
  error: write('error'),
  isLevelEnabled: (level) => level !== 'trace',
};

class Mailer {
  constructor(private readonly log: Logger) {}
  send(to: string): void {
    this.log.info({ to }, 'Mail sent');
  }
}

const app = new Application(new TestEngine(), { log });
app.container.class(Mailer, [LoggerKey]);
await app.start({ port: 3000 });
app.container.get(Mailer).send('ada@example.com');
await app.stop();
console.log(lines); // [ 'info Listening on http://127.0.0.1:3000 {}', 'info Mail sent {"to":"ada@example.com"}' ]
```

## Another library

`logMethods(write)` makes the five methods of a logger from one function, which gets each line's level, fields (`{}`
when it has none) and message. Use it for a library that takes its arguments another way, or to change the lines of
another logger. Add `isLevelEnabled` so that tracing costs nothing when it is off, and `child` if the library has its
own; without one, `call.addLogFields` adds the fields to each line.

```ts
import { logMethods, type Logger } from '@kiotajs/core';

// A library that takes the message first.
const lines: string[] = [];
const library = {
  log: (level: string, message: string, data: object) =>
    void lines.push(`${level} ${message} ${JSON.stringify(data)}`),
};

const log: Logger = {
  ...logMethods((level, fields, message) => {
    if (log.isLevelEnabled?.(level)) library.log(level, message, fields);
  }),
  isLevelEnabled: (level) => level !== 'trace' && level !== 'debug',
};

log.info({ orderId: 7 }, 'Order placed');
log.debug('Not written');
console.log(lines); // [ 'info Order placed {"orderId":7}' ]
```
