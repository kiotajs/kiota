import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  inject,
  Application,
  HttpError,
  reply,
  type Call,
  type Module,
} from '@kiotajs/core';
import { TestResponseKey, TestEngine, TestRequestKey } from '../src/index.js';

const users: Module = (app) => {
  app
    .get(
      '/users/:id',
      { params: z.object({ id: z.coerce.number() }) },
      ({ input, query }) => ({ id: input.params.id, full: query.has('full') }),
    )
    .post('/users', async (call) => {
      const { name } = await call.readBody(z.object({ name: z.string() }));
      return reply(201, { name }, { location: '/users/1' });
    })
    .get('/files/*rest', ({ params }) => params.rest)
    .get('/me', ({ headers }) => headers.get('x-user'));
};

async function started(module: Module = users) {
  const engine = new TestEngine();
  const app = new Application(engine).install(module);
  await app.start();
  return { engine, app, [Symbol.asyncDispose]: () => app.stop() };
}

describe('TestEngine', () => {
  it('runs routes in memory, with params, query and headers', async () => {
    await using ctx = await started();
    const { engine } = ctx;

    expect(await engine.get('/users/7?full')).toEqual({
      sent: true,
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: { id: 7, full: true },
    });
    expect(
      (await engine.get('/me', { headers: { 'X-User': 'ada' } })).body,
    ).toBe('ada');
    expect((await engine.get('/files/a/b%20c.txt')).body).toBe('a/b c.txt');
  });

  it('passes the body to readBody and keeps the reply', async () => {
    await using ctx = await started();
    const { engine } = ctx;

    expect(await engine.post('/users', { body: { name: 'Ada' } })).toEqual({
      sent: true,
      status: 201,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        location: '/users/1',
      },
      body: { name: 'Ada' },
    });
    expect((await engine.post('/users', { body: {} })).status).toBe(400);
  });

  it('sends json as testClient does, with its content type', async () => {
    const { engine, app } = await started((setup) => {
      setup.post('/', async (call) => ({
        type: call.headers.get('content-type'),
        body: await call.readBody((body) => body),
        raw: new TextDecoder().decode(await call.readRawBody()),
      }));
    });
    const at = new Date(0);
    const headers = { 'content-type': 'text/plain' };
    const sent = await engine.post('/', { json: { at }, body: 'x', headers });
    expect(sent.body).toEqual({
      type: 'application/json',
      body: { at: at.toISOString() },
      raw: JSON.stringify({ at }),
    });
    await app.stop();
  });

  it('refuses the json a server would refuse', async () => {
    const { engine, app } = await started((setup) => {
      const readBody = (call: Call) => call.readBody((body) => body);
      setup.post('/', readBody).post('/small', { bodyLimit: 10 }, readBody);
    });
    const proto: unknown = JSON.parse('{"__proto__":{"a":1}}');
    for (const json of ['text', 5, null, proto]) {
      expect((await engine.post('/', { json })).status).toBe(400);
    }
    const json = { text: 'more than ten bytes' };
    expect((await engine.post('/small', { json })).status).toBe(413);
    expect((await engine.post('/', { json })).body).toEqual(json);
    await app.stop();
  });

  it('refuses json that JSON can’t hold, rather than send no body', async () => {
    const { engine, app } = await started((setup) => {
      setup.post('/', () => 'ok');
    });
    for (const json of [() => ({ a: 1 }), { toJSON: () => undefined }]) {
      await expect(engine.post('/', { json })).rejects.toThrow(
        /JSON can't hold/,
      );
    }
    await app.stop();
  });

  it('answers unmatched requests with the 404 or 405', async () => {
    await using ctx = await started();
    const { engine } = ctx;

    for (const path of ['/nowhere', '/users/7/posts', '/files']) {
      expect((await engine.get(path)).status, path).toBe(404);
    }
    expect((await engine.delete('/users/7')).status).toBe(405);
    expect((await engine.get('/users/')).headers.allow).toBe('POST');
  });

  it('stops reading an idle stream when the request is aborted', async () => {
    let cancelled = 0;
    const idle = () =>
      new ReadableStream<string>({
        start(controller) {
          controller.enqueue('first');
        },
        cancel() {
          cancelled += 1;
        },
      });
    const engine = new TestEngine();
    await using app = new Application(engine).get('/events', idle);
    await app.start();
    const gone = new AbortController();
    const events = engine.get('/events', { signal: gone.signal });
    setTimeout(() => {
      gone.abort();
    }, 5);
    await events;
    await engine.get('/events', { signal: AbortSignal.abort() });
    expect(cancelled).toBe(2);
  });

  it('lets a handler respond itself through the response', async () => {
    await using ctx = await started((app) => {
      app.get(
        '/',
        inject([TestResponseKey], (response) => {
          Object.assign(response, { sent: true, status: 418, body: 'teapot' });
        }),
      );
    });
    const { engine } = ctx;

    expect(await engine.get('/')).toMatchObject({
      status: 418,
      body: 'teapot',
    });
  });

  it('holds the request in the scope under TestEngineRequest', async () => {
    await using ctx = await started((app) => {
      app.get('/', ({ scope }) => scope.get(TestRequestKey).url);
    });
    const { engine } = ctx;

    expect((await engine.get('/?x=1')).body).toBe('/?x=1');
  });

  it('rejects with an error the app left to the engine', async () => {
    await using ctx = await started((app) => {
      app
        .get('/boom', () => {
          throw new Error('boom');
        })
        .get('/http', () => {
          throw new HttpError(409);
        });
    });
    const { engine } = ctx;

    await expect(engine.get('/boom')).rejects.toThrow('boom');
    expect((await engine.get('/http')).status).toBe(409);
  });

  it('refuses calls before start and after stop', async () => {
    const engine = new TestEngine();
    const app = new Application(engine).get('/', () => 'ok');
    await expect(engine.get('/')).rejects.toThrow('has not started');
    await app.start();
    expect((await engine.get('/')).body).toBe('ok');
    await app.stop();
    await expect(engine.get('/')).rejects.toThrow('has stopped');
  });

  it('lets calls in flight finish before the app stops', async () => {
    const gate = Promise.withResolvers<undefined>();
    const { engine, app } = await started((app) => {
      app.get('/slow', async () => {
        await gate.promise;
        return 'done';
      });
    });
    const slow = engine.get('/slow');
    let stopped = false;
    const stopping = app.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(stopped).toBe(false);
    gate.resolve(undefined);
    expect((await slow).body).toBe('done');
    await stopping;
    expect(stopped).toBe(true);
  });

  it('starts once, reporting the address asked for', async () => {
    const engine = new TestEngine();
    const app = new Application(engine);
    expect(await app.start({ port: 8080 })).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
    });
    await expect(new Application(engine).start()).rejects.toThrow(
      'already started',
    );
  });
});

describe('Routing on TestEngine', () => {
  it('ignores one trailing slash', async () => {
    await using ctx = await started();
    const { engine } = ctx;
    expect((await engine.get('/users/7/')).body).toEqual({
      id: 7,
      full: false,
    });
    expect((await engine.get('/me/')).status).toBe(200);
  });

  it('answers a malformed escape with 400, before any handler', async () => {
    await using ctx = await started();
    const { engine } = ctx;
    expect(await engine.get('/users/%E0%A4%A')).toEqual({
      sent: true,
      status: 400,
      headers: { 'content-type': 'application/problem+json; charset=utf-8' },
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'The path has a malformed escape.',
      },
    });
  });

  it('ignores case in literal segments', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).get(
      '/Users/:id',
      ({ params }) => params,
    );
    await app.start();

    expect((await engine.get('/users/Ada')).body).toEqual({ id: 'Ada' });
  });

  it('accepts literal, :name and a last *name segment', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).get(
      '/files/:dir/*rest',
      ({ params }) => params,
    );
    await app.start();

    expect((await engine.get('/files/a/b/c')).body).toEqual({
      dir: 'a',
      rest: 'b/c',
    });
  });

  it('refuses a JSON body that is no object or array, as Express does', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).post('/', ({ readBody }) =>
      readBody((body) => body),
    );
    await app.start();
    const headers = { 'content-type': 'application/json' };
    const send = (rawBody: string) => engine.post('/', { rawBody, headers });

    expect((await send('5')).status).toBe(400);
    expect((await send('null')).status).toBe(400);
    expect((await send('[5]')).body).toEqual([5]);
  });

  it('sends a request on the connection it is given', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine, {
      trustProxy: ['10.0.0.1'],
    }).get('/', ({ client }) => client);
    await app.start();
    expect((await engine.get('/')).body).toEqual({
      address: '127.0.0.1',
      protocol: 'http',
    });
    const headers = { host: 'a.example', 'x-forwarded-for': '203.0.113.7' };
    const connection = { address: '10.0.0.1', secure: true };
    expect((await engine.get('/', { headers, connection })).body).toEqual({
      address: '203.0.113.7',
      protocol: 'https',
      host: 'a.example',
    });
  });
});
