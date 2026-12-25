import { describe, expect, expectTypeOf, it } from 'vitest';
import { inject, Application, reply, type Module } from '@kiotajs/core';
import { ExpressRequestKey, ExpressEngine } from '../src/index.js';
import { testClient } from '@kiotajs/testing';

const users: Module = (app) => {
  const names = new Map<string, string>();
  app
    .get(
      '/users/:id',
      inject([ExpressRequestKey], (request) => ({
        id: request.params.id,
        name: names.get(String(request.params.id)),
      })),
    )
    .post('/users', async ({ readBody }) => {
      const { id, name } = await readBody(
        (body) => body as { id: string; name: string },
      );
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
      .onStopped(() => {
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
  it('derives a client with more default headers, sharing the app', async () => {
    let stops = 0;
    const app = new Application(new ExpressEngine())
      .onStopped(() => {
        stops += 1;
      })
      .get('/whoami', ({ headers }) => ({
        authorization: headers.get('authorization'),
        tenant: headers.get('x-tenant'),
      }));
    const anonymous = (await testClient(app)).with({
      headers: { 'x-tenant': 'one' },
    });
    const admin = anonymous.with({
      headers: { authorization: 'Bearer staff' },
    });
    const other = admin.with({ headers: [['X-Tenant', 'two']] });

    expect(admin.url).toBe(anonymous.url);
    expect(await (await anonymous.get('/whoami')).json()).toEqual({
      authorization: null,
      tenant: 'one',
    });
    expect(await (await admin.get('/whoami')).json()).toEqual({
      authorization: 'Bearer staff',
      tenant: 'one',
    });
    expect(await (await other.get('/whoami')).json()).toEqual({
      authorization: 'Bearer staff',
      tenant: 'two',
    });
    const own = await admin.get('/whoami', {
      headers: { authorization: 'Bearer own' },
    });
    expect(await own.json()).toMatchObject({ authorization: 'Bearer own' });

    await admin.close();
    expect(stops).toBe(1);
    await expect(anonymous.get('/whoami')).rejects.toThrow();
    await anonymous.close();
    expect(stops).toBe(1);
  });

  it('sends default headers with every request, a request’s own winning', async () => {
    const app = new Application(new ExpressEngine()).get(
      '/whoami',
      ({ headers }) => ({
        authorization: headers.get('authorization'),
        tenant: headers.get('x-tenant'),
        type: headers.get('content-type'),
      }),
    );
    await using client = (await testClient(app)).with({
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
