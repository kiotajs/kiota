import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import { inject, HttpError, reply, Token } from '@kiotajs/core';
import { testClient } from '@kiotajs/testing';
import { ExpressResponseKey } from '../src/index.js';
import { make } from './make.js';

describe('Errors on Express', () => {
  it('answers an error nothing answered as Problem Details, and logs a 5xx', async () => {
    const { app, log } = make();
    const broken = new Error('secret');
    const busy = Object.assign(new Error('Try again in a minute'), {
      status: 503,
      expose: true,
      headers: { 'retry-after': '60' },
    });
    const thrown: Record<string, Error> = {
      broken,
      busy,
      missing: Object.assign(new Error('secret'), { status: 404 }),
      limited: Object.assign(new Error('Too many'), {
        statusCode: 429,
        expose: true,
      }),
    };
    app.get('/:error', ({ params }) => {
      throw thrown[params.error] ?? new Error('unknown');
    });
    await using client = await testClient(app);

    const answers: unknown[] = [];
    for (const path of ['/broken', '/busy', '/missing', '/limited']) {
      const response = await client.get(path);
      expect(response.headers.get('content-type'), path).toMatch(
        /^application\/problem\+json/,
      );
      expect(response.headers.get('retry-after'), path).toBe(
        path === '/busy' ? '60' : null,
      );
      const body = await response.json<{ status: number }>();
      expect(response.status).toBe(body.status);
      answers.push(body);
    }
    // A detail only where the error says to expose its message.
    const type = 'about:blank';
    expect(answers).toEqual([
      { type, title: 'Internal Server Error', status: 500 },
      {
        type,
        title: 'Service Unavailable',
        status: 503,
        detail: 'Try again in a minute',
      },
      { type, title: 'Not Found', status: 404 },
      { type, title: 'Too Many Requests', status: 429, detail: 'Too many' },
    ]);
    expect(
      log.entries.flatMap(({ level, fields }) =>
        level === 'error' ? [fields.err] : [],
      ),
    ).toEqual([broken, busy]);
  });

  it('leaves errors to an error handler added to the Express app', async () => {
    const { app } = make();
    app.get('/missing', () => {
      throw Object.assign(new Error('Not here'), { status: 404 });
    });
    await using client = await testClient(app);
    // Express tells error handlers by their four parameters.
    const handler: express.ErrorRequestHandler = (
      error: Error,
      _request,
      response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next,
    ) => {
      response.status(404).json({ error: error.message });
    };
    app.engine.express.use(handler);

    expect(await (await client.get('/missing')).json()).toEqual({
      error: 'Not here',
    });
  });

  it('runs a route once when an error handler answers nothing', async () => {
    let runs = 0;
    const { app } = make();
    app.get('/', () => {
      runs += 1;
      throw new Error('broken');
    });
    await using client = await testClient(app);
    const ignore: express.ErrorRequestHandler = (_error, _req, _res, next) => {
      next();
    };
    app.engine.express.use(ignore);
    expect((await client.get('/')).status).toBe(404);
    expect(runs).toBe(1);
  });

  it('never passes a request that failed on to later middleware', async () => {
    const { app, log } = make();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- What is tested.
    app.get('/broken', () => Promise.reject());
    await using client = await testClient(app);
    app.engine.express.use((_request, response) => {
      response.send('fallback');
    });
    expect((await client.get('/broken')).status).toBe(500);
    expect(log.lines('error')).toEqual(['error: A request failed']);
    expect(await (await client.get('/other')).text()).toBe('fallback');
  });

  it("answers middleware's errors through the app", async () => {
    const base = express().use(express.json());
    base.use('/denied', (_request, _response, next) => {
      next(new HttpError(403, 'No entry', { extensions: { code: 7 } }));
    });
    base.use('/broken', (_request, _response, next) => {
      next(new Error('secret'));
    });
    const seen: (number | undefined)[] = [];
    const { app } = make({ express: base });
    app
      .intercept((call, next) => {
        call.setHeader('x-request-id', 'abc');
        return next.handle(call);
      })
      .post('/', () => 'never')
      .onResponse((_call, { status }) => seen.push(status));
    await using client = await testClient(app);

    const malformed = await client.post('/', {
      body: '{',
      headers: { 'content-type': 'application/json' },
    });
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get('x-request-id')).toBe('abc');
    const denied = await client.get('/denied');
    expect(await denied.json()).toMatchObject({ detail: 'No entry', code: 7 });
    const broken = await client.get('/broken');
    expect(broken.status).toBe(500);
    expect(await broken.text()).not.toContain('secret');
    // Nothing in the app answered the last one.
    expect(seen).toEqual([400, 403, undefined]);
  });

  it('answers a reply it cannot send without its status and headers', async () => {
    const { app } = make();
    app
      .get(
        '/json',
        inject([ExpressResponseKey], (response) => {
          response.setHeader('x-kept', 'yes');
          return reply(201, { n: 1n }, { 'cache-control': 'max-age=60' });
        }),
      )
      .get('/header', () =>
        reply(200, 'x', { 'set-cookie': 'a=1', 'x-bad': 'a\nb' }),
      );
    await using client = await testClient(app);
    const json = await client.get('/json');
    expect(json.status).toBe(500);
    expect(json.headers.get('cache-control')).toBeNull();
    expect(json.headers.get('x-kept')).toBe('yes');
    const header = await client.get('/header');
    expect(header.status).toBe(500);
    expect(header.headers.get('set-cookie')).toBeNull();
  });

  it('sends the headers of the call with an error, under those the handler set itself', async () => {
    const { app } = make();
    app
      .intercept((call, next) => {
        call.setHeader('cache-control', 'no-store');
        return next.handle(call);
      })
      .get(
        '/own',
        inject([ExpressResponseKey], (response) => {
          response.set('Cache-Control', 'max-age=60');
          return { ok: true };
        }),
      )
      .get('/fail', () => {
        throw new HttpError(409);
      });
    await using client = await testClient(app);

    const own = await client.get('/own');
    expect(own.headers.get('cache-control')).toBe('max-age=60');
    const failed = await client.get('/fail');
    expect(failed.status).toBe(409);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    const missing = await client.get('/nowhere');
    expect(missing.headers.get('cache-control')).toBe('no-store');
  });

  it('logs an error after a complete response, keeping the connection', async () => {
    const { app, log } = make();
    const Tx = new Token<object>('Tx');
    app.container.factory(Tx, () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        throw new Error('commit failed');
      },
    });
    app.get(
      '/',
      inject([Tx], () => 'ok'),
    );
    await using client = await testClient(app);

    const response = await client.get('/');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
    await vi.waitFor(() => {
      expect(log.lines('error')).toEqual([
        'error: An error came after the response was sent',
      ]);
    });
    expect((await client.get('/')).status).toBe(200);
  });

  it('cuts the connection when an error comes after the response began', async () => {
    const { app, log } = make();
    app.get(
      '/',
      inject([ExpressResponseKey], (response) => {
        response.write('partial');
        throw new HttpError(404);
      }),
    );
    await using client = await testClient(app);

    const response = await client.get('/');
    await expect(response.text()).rejects.toThrow();
    expect(log.lines('error')).toEqual([
      'error: A request failed after its response began',
    ]);
  });
});
