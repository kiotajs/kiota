# Logging

> **Package:** `@kiotajs/core`

An app has a logger, `app.log`: an object with `trace`, `debug`, `info`, `warn` and `error`, from the most detailed
level to the most severe, each taking a message and any data.
The app logs the address it listens on and the errors an [exception handler](errors.md#exception-handlers) answered with a
server error status (`5xx`), such as with `app.exception(Error, 500)`, and its engine logs the errors no one else can
answer: for Express, one no error
handler answered (the client got a `500`) and one after the response was complete, such as a scoped service failing to
dispose. The container holds the logger under the `Log` key, so services can depend on it.

It defaults to a logger that writes to `console`, in tests too, so a request that fails with a `500` says why. It sends
`trace` to `console.debug`, because `console.trace` prints a stack trace rather than a log line, so `console` itself
is not a good logger to pass. Pass `log` to `new Application`
to use another: a [`testLogger()`](testing.md#checking-the-log) in tests, to keep them quiet and check what was logged,
or an object wrapping a logging library. Most libraries, such as pino, have a `trace` level; map it to the
closest one in those that don't. `trace` is for detail that would flood `debug`, and may be called on paths that run
for every request, so a wrapper should check the level is on before it formats anything, as pino does.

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
