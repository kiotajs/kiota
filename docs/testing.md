# Testing

> **Package:** `@kiotajs/testing` (a development dependency)

```sh
npm install --save-dev @kiotajs/testing
```

`@kiotajs/testing` has four helpers:

- **`testClient(app)`** starts an application on a free port on `127.0.0.1` and returns a client for it. The app runs as
  in production, engine, scopes, hooks and disposal included, so a test covers all of it. `client.close()` stops the app
  (see [Stopping the app](#stopping-the-app)).
- **`testCall(options?)`** makes a `Call` to hand a handler or an interceptor directly, without an app or an engine:
  `options.method`, `path`, `params`, `query` and `headers` are what the call reports of the request, `options.body` is
  what `readBody` checks (with the same `400` as a request), `options.input` is the route's checked input, and
  `options.container` is where its scope comes from. `call.dispose()` disposes the scope.
- **`TestEngine`** is an engine that serves the app in memory, with no server, socket or web framework (see
  [below](#testing-without-a-server)).
- **`testLogger(options?)`** is a logger that records what the app logs, for a test to check or to show when it fails
  (see [Checking the log](#checking-the-log)).

The client has `request(path, init?)`, which takes `fetch` options plus `json` (sent as a JSON body), and a shortcut per
method: `get`, `post`, `put`, `patch` and `delete`. Each returns the `fetch` `Response`, whose `json<T>()` takes the
type you expect the body to have (it is parsed, not checked; `unknown` without one). `client.with({ headers })` returns
a client for the same app that sends `headers` with every request, as an object, a `Headers` or a list of pairs, such as
an admin's token beside an anonymous client. Calling `with` again adds more, replacing the earlier ones by name, and a
request's own headers replace them all. The clients share the app, so close one of them, once. Most examples in these
docs use the client.

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

interface User {
  id: string;
  name: string;
}

const app = new Application(new ExpressEngine()).get('/me', ({ headers }) => {
  if (headers.get('authorization') !== 'Bearer ada') throw new HttpError(401);
  return { id: '7', name: 'Ada' } satisfies User;
});

const anonymous = await testClient(app);
const ada = anonymous.with({ headers: { authorization: 'Bearer ada' } });
try {
  const me = await (await ada.get('/me')).json<User>();
  console.log(me.name); // Ada
  console.log((await anonymous.get('/me')).status); // 401
} finally {
  await anonymous.close();
}
```

### Stopping the app

Stop the app in a `finally`, as above, so that a failed expectation doesn't leave it listening. `client.close()` stops
it, as `app.stop()` does, and `call.dispose()` disposes a `testCall`'s scope. The client, the call, `Application`,
`Container` and `Scope` are also `AsyncDisposable`, so `await using client = await testClient(app)` does the same at the
end of the block. Use it where the runtime has it: Node.js 24 and later, or code compiled with a TypeScript `target`
below `ESNext` (or by Vitest, which compiles tests), which rewrites it as a `finally`. Node.js 22 can't parse it, so
these docs use `finally`, and their examples run on Node.js 22 as they are.

## Testing without a server

`new TestEngine()` takes the place of `ExpressEngine`: start the app on it, then send requests with `engine.call(method,
path, options?)` or its shortcuts `get`, `post`, `put`, `patch` and `delete`. `options.json` is sent as a JSON body,
which the application parses as it does on a server, so it refuses one over its `bodyLimit`. `options.body` is the body
as a parsed value instead, which arrives as the JSON it would be sent as (a `Date` as a string). `options.headers` are
the headers; abort `options.signal` to act as a client that goes away (`call.signal` follows it). Each resolves to the
response as a client reads it, `{ sent, status, headers, body }`: the headers by lower-case name, and the body by its
content type, so the value of JSON, a string for text, and otherwise a `Uint8Array`. It needs no web framework, so it
fits a unit test of a [module](modules.md).

Everything is as on a server, since the application itself matches routes, checks bodies and encodes responses. Only an
error the app doesn't answer differs: it rejects the call, so the test sees it rather than a `500`.

```ts
import { z } from 'zod';
import { Application, HttpError, reply, type Module } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const notes: Module = (app) => {
  const saved: string[] = [];
  app
    .post('/notes', { body: z.object({ text: z.string() }) }, ({ input }) => {
      saved.push(input.body.text);
      return reply(
        201,
        { id: saved.length },
        { location: `/notes/${String(saved.length)}` },
      );
    })
    .get(
      '/notes/:id',
      { params: z.object({ id: z.coerce.number() }) },
      ({ input }) => {
        const text = saved[input.params.id - 1];
        if (text === undefined) throw new HttpError(404);
        return { text };
      },
    );
};

const engine = new TestEngine();
const app = new Application(engine).install(notes);
try {
  await app.start();

  console.log(await engine.post('/notes', { json: { text: 'hi' } }));
  // { sent: true, status: 201, headers: { location: '/notes/1', 'content-type': 'application/json; charset=utf-8' }, body: { id: 1 } }
  console.log((await engine.get('/notes/1')).body); // { text: 'hi' }
  console.log((await engine.get('/notes/2')).status); // 404
} finally {
  await app.stop();
}
```

To send a body as a client does, such as a malformed or too large one, give its bytes or text as `options.rawBody`, with
its `content-type` in `options.headers`. `options.connection` is the connection the request comes on, for
[`call.client`](requests.md#the-clients-address): `{ address: '10.0.0.1', secure: true }`. A stream a handler returns is
read to its end. The engine refuses calls before the app starts and after it stops; `stop` waits for the calls in
flight, and `stop({ timeout })` rejects those still running after the timeout, as a server closes their connections.

The scope of each request holds the engine's own request and response (a `TestRequest` and a `TestResponse`) under
`TestRequestKey` and `TestResponseKey`. A handler that responds itself sets the response's fields, `sent` included,
before it returns. Use `testClient` with the real engine when what the server does matters: Express middleware or
Fastify plugins, real HTTP.

## Checking the log

The app logs to `console` by default (through `consoleLogger()`), in tests too. Pass a
`testLogger()` as the app's `log` to keep what it logs: `log.lines()` returns each message as `level: message` (or only
those of one level, `log.lines('error')`), and `log.entries` holds the fields of each too, such as the error a request
failed with, under `err`. `log.clear()` forgets them. With `{ print: 'warn' }` it also writes warnings and errors to the
console as they come, which shows why a test got a `500` without changing the test. It records from `debug` up; pass
`{ level: 'trace' }` to also keep what the app [traces](logging.md#tracing), such as which route a request matched.

```ts
import { Application } from '@kiotajs/core';
import { TestEngine, testLogger } from '@kiotajs/testing';

const log = testLogger();
const engine = new TestEngine();
const app = new Application(engine, { log })
  .exception(Error, 500)
  .get('/fail', () => {
    throw new Error('The database is down');
  });
try {
  await app.start({ port: 3000 });
  console.log((await engine.get('/fail')).status); // 500
} finally {
  await app.stop();
}

console.log(log.lines());
// [ 'info: Listening on http://127.0.0.1:3000', 'error: A request failed' ]
console.log((log.entries[1]?.fields.err as Error).message); // The database is down
```

## Unit tests

A unit test builds the handler with its dependencies, or test doubles, and calls it with a `testCall`. For an
interceptor, `next` can be a stub `Handler`:

```ts
import {
  HttpError,
  type Call,
  type Interceptor,
  type Handler,
} from '@kiotajs/core';
import { testCall } from '@kiotajs/testing';

type WithId = { params: { id: string } };

class UserHandler implements Handler<WithId> {
  readonly #names: ReadonlyMap<string, string>;
  constructor(names: ReadonlyMap<string, string>) {
    this.#names = names;
  }
  handle({ params: { id } }: Call<WithId>): unknown {
    const name = this.#names.get(id);
    if (name === undefined) throw new HttpError(404);
    return { id, name };
  }
}

const handler = new UserHandler(new Map([['7', 'Ada']]));
const call = testCall({ params: { id: '7' } });
console.log(handler.handle(call)); // { id: '7', name: 'Ada' }
await call.dispose();

const requireUser: Interceptor = {
  intercept: (call, next) => {
    if (!call.headers.has('x-user')) throw new HttpError(401);
    return next.handle(call);
  },
};
const ada = testCall({ headers: { 'x-user': 'ada' } });
console.log(requireUser.intercept(ada, { handle: () => 'ok' })); // ok
await ada.dispose();
```

For a handler of a route that [declares its input](requests.md#declare-the-input), pass what the
route's schemas would have returned as `options.input`, such as `{ params: { id: 7 }, body: { text: 'hi' } }`: the
call takes its type, so it fits the handler.

Give the call's scope what else the code takes from it. For [the engine's own
request](handlers.md#the-engines-own-objects) that is a fake one, with only what the code reads:
`call.scope.value(ExpressRequestKey, { ip: '::1' } as Request)`. An `inject` handler takes its services from the scope
as well, so `options.container` holds them. To replace services in an app test instead, install the app's modules, then
register each test double with `{ override: true }` before the app starts (see [Testing with the
container](di/testing.md)).

To check an engine of your own, `@kiotajs/testing/engine` has `engineChecks`: see [Checking an
engine](engines.md#checking-an-engine). For the container on its own, see [Testing with the container](di/testing.md).
