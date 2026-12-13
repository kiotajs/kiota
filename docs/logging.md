# Logging

> **Package:** `@kiotajs/core`

An app has a logger, `app.log`: an object with `debug`, `info`, `warn` and `error`, each taking a message and any data.
The app logs the address it listens on and the errors an [exception handler](errors.md#exception-handlers) answered with a
server error status (`5xx`), such as with `app.exception(Error, 500)`, and its engine logs the errors no one else can
answer: for Express, one no error
handler answered (the client got a `500`) and one after the response was complete, such as a scoped service failing to
dispose. The container holds the logger under the `Log` key, so services can depend on it.

It defaults to `console`, quiet when `NODE_ENV` is `test`, as under Vitest, as Express itself is (a test checks what was
logged with [`testLogger()`](testing.md#checking-the-log)). Pass `log` to
`new Application` to use another: `console` itself to see everything in tests, or an object wrapping a logging library.

```ts
import { Application, Log, type Logger } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const lines: string[] = [];
const log: Logger = {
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
