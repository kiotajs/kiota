# Handling errors

> **Package:** `@kiotajs/core`

When a request fails, the application answers it with an error response. This page covers `HttpError`, which answers
with an HTTP status as Problem Details, and exception handlers, which map your own errors to responses.

## HTTP errors

Throw an `HttpError` from a handler, an interceptor or a service they use to answer with an HTTP error. The application
turns it into a [Problem Details](https://www.rfc-editor.org/rfc/rfc9457) response, `application/problem+json`, the same
on every engine. A request no route matches is a `404` the same way, or a `405` with an `Allow` header when the path has
routes for other methods. A path with a malformed escape, such as `%E0%A4%A`, is a `400`.

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine()).post('/users', () => {
  throw new HttpError(422, 'Name is required', {
    extensions: { errors: [{ field: 'name', message: 'missing' }] },
  });
});

const client = await testClient(app);
try {
  const invalid = await client.post('/users');
  console.log(invalid.status, await invalid.json());
  // 422 { errors: [...], type: 'about:blank', title: 'Unprocessable Entity', status: 422, detail: 'Name is required' }

  console.log(await (await client.get('/nowhere')).json());
  // { type: 'about:blank', title: 'Not Found', status: 404 }
} finally {
  await client.close();
}
```

An error can carry response headers too, such as the `WWW-Authenticate` that goes with a `401`:

```ts
import { Application, HttpError } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const engine = new TestEngine();
const app = new Application(engine).get('/me', ({ headers }) => {
  if (!headers.has('authorization')) {
    throw new HttpError(401, 'Sign in first', {
      headers: { 'www-authenticate': 'Bearer realm="api"' },
    });
  }
  return { name: 'Ada' };
});
await app.start();

const response = await engine.get('/me');
console.log(response.status, response.headers);
// 401 { 'www-authenticate': 'Bearer realm="api"', 'content-type': 'application/problem+json; charset=utf-8' }
await app.stop();
```

`new HttpError(status, detail?, options?)` takes a `detail` for the client, so leave it out when there is nothing to
tell. `options.type` is a URI that names the kind of problem (`about:blank` by default), so clients can tell apart two
problems with the same status. `options.title` replaces the status text, `options.extensions` adds members (never
replacing the standard ones), `options.cause` keeps the cause, and `options.headers` adds response headers, such as
`WWW-Authenticate` on a `401` or `Retry-After` on a `429` or `503` (`content-type` stays `application/problem+json`).
The conversion happens outside every interceptor, so an interceptor can catch an `HttpError` from `next.handle(call)`
and return something else, such as a custom 404 page. Any other error needs an [exception handler](#exception-handlers),
or is one [nothing answers](#errors-nothing-answers).

## Exception handlers

Services shouldn't need to know about HTTP. Let them throw their own errors, and map each error class to a response
once, with `app.exception(ErrorClass, (error, call) => ...)`. What the handler returns is the response, as with a route
handler, and it can throw (or return) an `HttpError` to answer with Problem Details instead. When a status is all you
need, give it in place of the handler: `app.exception(NotFoundError, 404)` answers as if the handler threw
`new HttpError(404, error.message)`, so the error's message is sent as the `detail`. A server error status (`5xx`), such
as `app.exception(DbError, 503)`, sends no `detail`: the message is about the server, not for the client. When several
errors share a status, give each a `type`, a URI clients can tell them apart by, and a `title` if you like:
`app.exception(PricesChangedError, 422, { type: 'https://example.com/problems/prices-changed' })`. The most
specific class registered wins, so a handler for `UserNotFoundError` beats one for its base class `NotFoundError`. An
`HttpError` only goes to a handler for `HttpError` or one of its subclasses, so a catch-all such as
`app.exception(Error, 500)` leaves 400s and 404s as they are. An error that an exception handler answers with a server
error status (`5xx`) is still written to the app's [log](logging.md), so a catch-all doesn't hide faults; an `HttpError`
you throw yourself is not logged, since it is the answer you meant.

```ts
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

class NotFoundError extends Error {}
class ConflictError extends Error {}

const app = new Application(new ExpressEngine())
  .exception(NotFoundError, 404, {
    type: 'https://example.com/problems/no-user',
  })
  .exception(ConflictError, (error, { path }) =>
    reply(409, { error: error.message, path }),
  )
  .get('/users/:id', ({ params }) => {
    throw new NotFoundError(`No user ${params.id}`);
  })
  .post('/users', () => {
    throw new ConflictError('That name is taken');
  });

const client = await testClient(app);
try {
  console.log(await (await client.get('/users/7')).json());
  // { type: 'https://example.com/problems/no-user', title: 'Not Found', status: 404, detail: 'No user 7' }
  console.log(await (await client.post('/users')).json());
  // { error: 'That name is taken', path: '/users' }
} finally {
  await client.close();
}
```

Exception handlers run outside every interceptor, so interceptors see the original error. Registering one for
`HttpError` itself replaces the Problem Details format everywhere, the 404 for unmatched requests included. It can also
answer only some statuses: the errors it returns nothing for keep their Problem Details, and a plain value it returns is
sent with the error's status (use `reply` for another one).

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  .exception(HttpError, (error) =>
    error.status === 404 ? { message: 'Nothing here' } : undefined,
  )
  .get('/teapot', () => {
    throw new HttpError(418);
  });

const client = await testClient(app);
try {
  const missing = await client.get('/nowhere');
  console.log(missing.status, await missing.json()); // 404 { message: 'Nothing here' }
  const teapot = await client.get('/teapot');
  console.log(teapot.status, await teapot.json());
  // 418 { type: 'about:blank', title: "I'm a Teapot", status: 418 }
} finally {
  await client.close();
}
```

### On a group

A group can have exception handlers of its own, for its routes only: `group.exception(type, handler)` takes the same
arguments. For an error a route throws, the handlers of its innermost group are tried first, then those of each
enclosing group, then the app's; the first level with a handler for the error answers it, even when an outer level has
one for a more specific class. So an admin API can answer the errors of its routes its own way, while the app keeps its
handlers for the rest. Requests no route matched get only the app's handlers.

```ts
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

class NotFoundError extends Error {}

const app = new Application(new ExpressEngine())
  .exception(NotFoundError, 404)
  .group('/admin', (admin) =>
    admin
      .exception(NotFoundError, (error) =>
        reply(404, { admin: true, missing: error.message }),
      )
      .get('/users/:id', ({ params }) => {
        throw new NotFoundError(`user ${params.id}`);
      }),
  )
  .get('/users/:id', ({ params }) => {
    throw new NotFoundError(`No user ${params.id}`);
  });

const client = await testClient(app);
try {
  console.log(await (await client.get('/admin/users/7')).json());
  // { admin: true, missing: 'user 7' }
  console.log(await (await client.get('/users/7')).json());
  // { type: 'about:blank', title: 'Not Found', status: 404, detail: 'No user 7' }
} finally {
  await client.close();
}
```

[Details](#details) lists what happens when an exception handler throws or returns nothing.

## Errors nothing answers

An error that is neither an `HttpError` nor mapped by an exception handler is a fault: it is written to the app's
[log](logging.md) with `log.error`, and the client gets Problem Details that say nothing of it:
`{ type: 'about:blank', title: 'Internal Server Error', status: 500 }`. It is the same on every engine, with one step
before it on a framework: [Express's error handlers](express.md#errors) and [Fastify's](fastify.md#errors) have their
turn first, if you added any. `TestEngine` rejects its call with the error instead, so a test sees it.

Errors of other libraries often carry a `status` or `statusCode`, and that is used when it is an error status. One with a
`4xx` status is the client's mistake, and isn't logged. An error's message is the `detail` only when the error says that
it may be shown, with `expose: true`, and string `headers` it carries, such as `Retry-After`, are sent.

An error after the response has begun, such as a stream that fails halfway, can't be answered any more: it is logged, and
the connection is cut, so that the client sees that the response is incomplete. One after the whole response, such as a
scoped service that fails to dispose, is logged.

## Details

- A handler, an interceptor or an exception handler that returns an `HttpError` answers as if it had thrown it: the
  interceptors around it see it thrown, and it is answered with its Problem Details, never sent as a body.
- An error after the response has begun (the handler wrote part of it) can't be answered, not even an `HttpError`: see
  [Errors nothing answers](#errors-nothing-answers).
- An error an exception handler throws is mapped too, by its own handler, so a `DbError` handler can rethrow a
  `NotFoundError` and let that handler answer. Each handler runs at most once per request, so one that rethrows its own
  error sends it on to an enclosing group's or the app's handler for it, if there is one.
- An exception handler that returns nothing and doesn't respond itself through the engine's response hasn't answered: the
  error is handled as if it had no handler, so an `HttpError` gets its Problem Details and any other error is one
  [nothing answers](#errors-nothing-answers). Logging and returning nothing is safe.
- A plain value an exception handler returns for an `HttpError` is sent with the error's status. For any other error it
  is sent like a route handler's value, with the status already set (200 unless something set one).
