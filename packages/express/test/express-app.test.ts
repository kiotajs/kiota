import express from 'express';
import { describe, expect, it } from 'vitest';
import { testClient } from '@kiotajs/testing';
import { middleware } from '../src/index.js';
import { make } from './make.js';

describe("The engine's Express app", () => {
  it('runs middleware a start hook adds before every route', async () => {
    const { app } = make();
    app
      .get('/', () => 'ok')
      .onStart(() => {
        app.engine.express.use((_request, response, next) => {
          response.set('x-started', 'yes');
          next();
        });
      });
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(await response.text()).toBe('ok');
    expect(response.headers.get('x-started')).toBe('yes');
  });

  it('runs what is added after start before the 404', async () => {
    const { app } = make();
    app.get('/', () => 'home');
    await using client = await testClient(app);
    app.engine.express.get('/health', (_request, response) => {
      response.send('ok');
    });

    expect(await (await client.get('/health')).text()).toBe('ok');
    expect((await client.get('/nowhere')).status).toBe(404);
  });

  it('lets middleware added after start see OPTIONS requests', async () => {
    const { app } = make();
    app.get('/a', () => 'a');
    await using client = await testClient(app);
    app.engine.express.use((request, response, next) => {
      if (request.method !== 'OPTIONS') {
        next();
        return;
      }
      response.status(204).set('x-late', 'yes').end();
    });
    const response = await client.request('/a', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('x-late')).toBe('yes');
  });

  it('answers OPTIONS for its own routes, and leaves the rest to kiota', async () => {
    const base = express();
    base.get('/own', (_request, response) => {
      response.send('own');
    });
    const { app } = make({ express: base });
    app.get('/ours', () => 'ours');
    await using client = await testClient(app);
    const own = await client.request('/own', { method: 'OPTIONS' });
    expect(own.headers.get('allow')).toBe('GET, HEAD');
    const ours = await client.request('/ours', { method: 'OPTIONS' });
    expect(ours.status).toBe(204);
  });

  it.each(['case sensitive routing', 'strict routing'])(
    "keeps %s to its own routes, not the application's",
    async (setting) => {
      const base = express().enable(setting);
      base.get('/Own', (_request, response) => {
        response.send('own');
      });
      const { app } = make({ express: base });
      app.get('/Users', () => 'users');
      await using client = await testClient(app);
      expect((await client.get('/users/')).status).toBe(200);
      expect((await client.get('/Own')).status).toBe(200);
      expect((await client.get('/own/')).status).toBe(404);
    },
  );

  it('never runs a route that its middleware passed over', async () => {
    const base = express();
    base.use('/admin', (_request, _response, next) => {
      next('router');
    });
    const seen: unknown[] = [];
    const { app } = make({ express: base });
    app
      .get('/admin/users', () => 'secret')
      .onResponse((_call, { status }) => seen.push(status));
    await using client = await testClient(app);
    expect((await client.get('/admin/users')).status).toBe(404);
    expect((await client.post('/admin/users')).status).toBe(405);
    expect(seen).toEqual([404, 405]);
  });

  it("has parameters of its own, so changing them leaves the call's alone", async () => {
    const { app } = make();
    app.get(
      '/users/:id',
      {
        interceptors: [
          middleware((request, _response, next) => {
            (request.params as Record<string, unknown>).id = 7;
            next();
          }),
        ],
      },
      ({ params }) => ({ id: params.id }),
    );
    await using client = await testClient(app);
    expect(await (await client.get('/users/8')).json()).toEqual({ id: '8' });
  });
});
