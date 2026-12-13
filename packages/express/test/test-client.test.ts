import { describe, expect, expectTypeOf, it } from 'vitest';
import { Application, reply } from '@kiotajs/core';
import { ExpressEngine, type ExpressModule } from '../src/index.js';
import { testClient } from '@kiotajs/testing';

const users: ExpressModule = (app) => {
  const names = new Map<string, string>();
  app
    .get('/users/:id', ({ request }) => ({
      id: request.params.id,
      name: names.get(String(request.params.id)),
    }))
    .post('/users', ({ request }) => {
      const { id, name } = request.body as { id: string; name: string };
      names.set(id, name);
      return reply(201, { id, name });
    });
};

describe('testClient', () => {
  it('starts the app on a local port and sends requests to it', async () => {
    await using client = await testClient(
      new Application(new ExpressEngine()).install(users),
    );
    expect(client.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const created = await client.post('/users', {
      json: { id: '7', name: 'Ada' },
    });
    expect(created.status).toBe(201);
    expect(await (await client.get('/users/7')).json()).toEqual({
      id: '7',
      name: 'Ada',
    });
  });

  it('stops the app on close', async () => {
    let stopped = false;
    const app = new Application(new ExpressEngine())
      .onStop(() => {
        stopped = true;
      })
      .get('/', () => 'ok');
    const client = await testClient(app);

    expect(await (await client.request('/')).text()).toBe('ok');
    await client.close();
    expect(stopped).toBe(true);
    await expect(client.get('/')).rejects.toThrow();
  });
});

describe('testClient options and responses', () => {
  it('sends default headers with every request, a request’s own winning', async () => {
    const app = new Application(new ExpressEngine()).get(
      '/whoami',
      ({ headers }) => ({
        authorization: headers.get('authorization'),
        tenant: headers.get('x-tenant'),
        type: headers.get('content-type'),
      }),
    );
    await using client = await testClient(app, {
      headers: new Headers({ authorization: 'Bearer a', 'x-tenant': 'one' }),
    });

    expect(await (await client.get('/whoami')).json()).toEqual({
      authorization: 'Bearer a',
      tenant: 'one',
      type: null,
    });
    const own = await client.get('/whoami', {
      headers: [['Authorization', 'Bearer b']],
    });
    expect(await own.json()).toMatchObject({
      authorization: 'Bearer b',
      tenant: 'one',
    });
  });

  it('types json() with the expected body', async () => {
    await using client = await testClient(
      new Application(new ExpressEngine()).install(users),
    );
    await client.post('/users', { json: { id: '1', name: 'Ada' } });

    const user = await (await client.get('/users/1')).json<{ name: string }>();
    expectTypeOf(user).toEqualTypeOf<{ name: string }>();
    expect(user.name).toBe('Ada');
    expectTypeOf(
      await (await client.get('/users/1')).json(),
    ).toEqualTypeOf<unknown>();
  });
});
