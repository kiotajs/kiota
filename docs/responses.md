# Responses

> **Package:** `@kiotajs/core`

A handler answers a request by returning a value, which the engine sends, or by responding itself through the engine's
response. This page covers both, setting the status and headers, and hooks that run once each response is sent.

## Return a value

A handler receives the `Call`: what it needs to read the request on any engine (`method`, `path`, `params`, `query`,
`headers`, and `param` and `receive`, see [Reading the request](requests.md#reading-the-request)), the request's
`scope`, and the engine's own `request` and `response` for the rest. **What it returns is the response**, and the engine
sends it, keeping any status or headers the handler set on `call.response`. To set the status and headers on any engine,
return `reply(status, body?, headers?)`: `reply(201, user)`, `reply(204)`. A handler that throws an `HttpError` answers
with that error (see [Handling errors](errors.md)).

## Respond yourself

A handler can respond itself through `call.response`. When it has done so by the time it returns, it can return
nothing. **When it responds later** (such as with `response.sendFile(...)`, which sends the file once it has read it, or
in a callback), **it returns `responded`**, so the engine sends nothing. The app waits for that response to finish (or
the client to go away) before it runs [response hooks](#response-hooks) and closes the request's scope, so a response
sent later can still use scoped services.

A handler that returns nothing (`undefined`) and hasn't responded is answered with `204 No Content` (or with the status
it set, and no body), so a forgotten `return` never leaves the client waiting.

```ts
import { Application, reply, responded } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const app = new Application(new ExpressEngine())
  .get('/users/:id', ({ params }) => ({ id: params.id }))
  .post('/users', ({ request }) =>
    reply(201, { created: request.body as unknown }, { location: '/users/8' }),
  )
  .delete('/users/:id', () => {
    // Deleted: nothing to send, so the client gets 204.
  })
  .get('/teapot', ({ response }) => {
    response.status(418).send("I'm a teapot");
  })
  .get('/later', ({ response }) => {
    setTimeout(() => response.send('done'), 10);
    return responded;
  });

const client = await testClient(app);
try {
  console.log(await (await client.get('/users/7')).json()); // { id: '7' }
  console.log((await client.delete('/users/7')).status); // 204
  console.log((await client.get('/teapot')).status); // 418
  console.log(await (await client.get('/later')).text()); // done
} finally {
  await client.close();
}
```

How an engine turns a value into a body is up to the engine: see [the Express engine](express.md) for Express's
rules.

## Response hooks

An interceptor sees what the handler returned or threw, but not the response that was sent: [exception
handlers](errors.md#exception-handlers) and the Problem Details for an `HttpError` are made outside every interceptor.
To log or measure requests by the status the client got, use `app.onResponse((call, info) => ...)`. It runs once each
request is answered, unmatched ones included, with:

- `info.status`, the status sent, or `undefined` when the app left an error to the engine (Express then answers it, by
  default with a `500`);
- `info.error`, what the handler, an interceptor or a service threw, answered or not (absent when nothing threw);
- `info.duration`, in milliseconds since the app began handling the request.

```ts
import { Application, HttpError } from '@kiotajs/core';
import { ExpressEngine } from '@kiotajs/express';
import { testClient } from '@kiotajs/testing';

const log: string[] = [];
const app = new Application(new ExpressEngine())
  .onResponse(({ method, path }, { status, error }) => {
    log.push(
      `${method} ${path} ${String(status)}${error === undefined ? '' : ' (error)'}`,
    );
  })
  .get('/users/:id', () => {
    throw new HttpError(404);
  })
  .get('/', () => 'home');

const client = await testClient(app);
try {
  await client.get('/');
  await client.get('/users/7');
  await client.get('/nowhere');

  console.log(log); // [ 'GET / 200', 'GET /users/7 404 (error)', 'GET /nowhere 404 (error)' ]
} finally {
  await client.close();
}
```

Hooks run once the response is complete (for a handler that responds itself, when it finishes, or when the client goes
away), in the order added, before the request's scope is disposed, so they can still resolve from `call.scope`. The
response is out by then, so a hook can't change it, and an error a hook throws goes to the engine (for Express, to the
app's [log](logging.md)) once the other hooks have run.
