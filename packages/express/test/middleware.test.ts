import { once } from 'node:events';
import { connect } from 'node:net';
import express, { type RequestHandler } from 'express';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  inject,
  Application,
  HttpError,
  service,
  Token,
  type Interceptor,
  type InterceptorFunction,
} from '@kiotajs/core';
import { testClient } from '@kiotajs/testing';
import {
  ExpressResponseKey,
  ExpressRequestKey,
  ExpressEngine,
  middleware,
} from '../src/index.js';

class Limited extends Error {}

function app() {
  return new Application(new ExpressEngine());
}

describe('middleware', () => {
  it('runs on its group only, and goes on when it calls next', async () => {
    const seen: string[] = [];
    const tag: RequestHandler = (req, res, next) => {
      seen.push(req.path);
      res.setHeader('x-tag', 'yes');
      next();
    };
    await using client = await testClient(
      app()
        .get('/open', () => 'open')
        .group('/api', (api) => {
          api.intercept(middleware(tag));
          api.get('/items/:id', ({ params }) => ({ id: params.id }));
        }),
    );

    const item = await client.get('/api/items/7');
    expect(item.status).toBe(200);
    expect(item.headers.get('x-tag')).toBe('yes');
    expect(await item.json()).toEqual({ id: '7' });
    expect((await client.get('/open')).headers.get('x-tag')).toBeNull();
    expect(seen).toEqual(['/api/items/7']);
  });

  it('answers the request when the middleware answers', async () => {
    let handled = false;
    const limiter: RequestHandler = (_req, res) => {
      res.status(429).setHeader('retry-after', '60');
      res.json({ limited: true });
    };
    await using client = await testClient(
      app().get('/checkout', { interceptors: [middleware(limiter)] }, () => {
        handled = true;
        return 'ok';
      }),
    );

    const response = await client.get('/checkout');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await response.json()).toEqual({ limited: true });
    expect(handled).toBe(false);
  });

  it('reports the status the middleware sent to onResponse', async () => {
    const statuses: (number | undefined)[] = [];
    const limiter: RequestHandler = (_req, res) => {
      res.status(429).send('slow down');
    };
    await using client = await testClient(
      app()
        .onResponse((_request, { status }) => {
          statuses.push(status);
        })
        .get('/', { interceptors: [middleware(limiter)] }, () => 'ok'),
    );
    expect((await client.get('/')).status).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(statuses).toEqual([429]);
  });

  it('waits for middleware that answers later', async () => {
    const later: RequestHandler = (_req, res) => {
      setTimeout(() => res.status(202).send('later'), 10);
    };
    await using client = await testClient(
      app().get(
        '/later',
        { interceptors: [middleware(later)] },
        () => 'handler',
      ),
    );
    const response = await client.get('/later');
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('later');
  });

  it('sends next(error) to the exception handlers and Problem Details', async () => {
    const failing: RequestHandler = (req, _res, next) => {
      next(
        req.path === '/http'
          ? new HttpError(429, 'Too many requests', {
              headers: { 'retry-after': '30' },
            })
          : new Limited('limited'),
      );
    };
    await using client = await testClient(
      app()
        .intercept(middleware(failing))
        .get('/http', () => 'never')
        .get('/mapped', () => 'never')
        .exception(Limited, 503),
    );

    const http = await client.get('/http');
    expect(http.status).toBe(429);
    expect(http.headers.get('content-type')).toMatch(
      /^application\/problem\+json/,
    );
    expect(http.headers.get('retry-after')).toBe('30');
    expect(await http.json()).toMatchObject({
      status: 429,
      detail: 'Too many requests',
    });
    expect((await client.get('/mapped')).status).toBe(503);
  });

  it('answers an Express client error with its status, past a catch-all handler', async () => {
    await using client = await testClient(
      new Application(new ExpressEngine({ express: express() }))
        .post(
          '/notes',
          { interceptors: [middleware(express.json())] },
          inject([ExpressRequestKey], (request) => request.body as unknown),
        )
        .exception(Error, 500),
    );
    const response = await client.post('/notes', {
      body: '{ not json',
      headers: { 'content-type': 'application/json' },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ status: 400 });
    const ok = await client.post('/notes', { json: { a: 1 } });
    expect(await ok.json()).toEqual({ a: 1 });
  });

  it('treats a throw or a rejected promise as next(error)', async () => {
    const throws: RequestHandler = () => {
      throw new HttpError(403, 'No');
    };
    const rejects: RequestHandler = async () => {
      await Promise.resolve();
      throw new HttpError(401, 'Who?');
    };
    await using client = await testClient(
      app()
        .get('/throws', { interceptors: [middleware(throws)] }, () => 'never')
        .get(
          '/rejects',
          { interceptors: [middleware(rejects)] },
          () => 'never',
        ),
    );
    expect((await client.get('/throws')).status).toBe(403);
    expect((await client.get('/rejects')).status).toBe(401);
  });

  it('runs several middleware in order', async () => {
    const order: string[] = [];
    const step =
      (name: string): RequestHandler =>
      (_req, _res, next) => {
        order.push(name);
        next();
      };
    await using client = await testClient(
      app().get('/', { interceptors: [middleware(step('a'), step('b'))] }, () =>
        order.join(','),
      ),
    );
    expect(await (await client.get('/')).text()).toBe('a,b');
  });

  it("refuses next('route')", async () => {
    const skip: RequestHandler = (_req, _res, next) => {
      next('route');
    };
    await using client = await testClient(
      app()
        .get('/', { interceptors: [middleware(skip)] }, () => 'never')
        .exception(TypeError, (error) => ({ message: error.message })),
    );
    expect(await (await client.get('/')).json()).toEqual({
      message: "next('route') skips routes, which middleware() can't do.",
    });
  });

  it('works as a service built from configuration', async () => {
    const Limit = new Token<Interceptor>('Limit');
    const built: number[] = [];
    await using client = await testClient(
      app()
        .group('/auth', (auth) => {
          auth.intercept(service(Limit));
          auth.post('/login', () => 'ok');
        })
        .install((setup) => {
          setup.container.factory(Limit, () => {
            built.push(1);
            return {
              intercept: middleware((_req, res, next) => {
                res.setHeader('x-limit', '5');
                next();
              }),
            };
          });
        }),
    );
    expect((await client.post('/auth/login')).headers.get('x-limit')).toBe('5');
    await client.post('/auth/login');
    expect(built).toEqual([1]);
  });

  it('needs at least one middleware function', () => {
    expect(() => middleware()).toThrow(TypeError);
    expect(() => middleware('x' as never)).toThrow(TypeError);
  });

  it('is an interceptor', () => {
    expectTypeOf(
      middleware((_q, _s, next) => {
        next();
      }),
    ).toEqualTypeOf<InterceptorFunction>();
  });

  it('ends the request when the client left before the middleware ran', async () => {
    let ran = false;
    let end = (): void => undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    await using client = await testClient(
      app()
        .onResponse(() => {
          end();
        })
        .get(
          '/',
          {
            interceptors: [
              async (call, next) => {
                socket.destroy();
                await once(call.scope.get(ExpressResponseKey), 'close');
                return next.handle(call);
              },
              middleware((_req, res) => {
                ran = true;
                res.status(429).send('no');
              }),
            ],
          },
          () => 'x',
        ),
    );
    const socket = connect(Number(new URL(client.url).port), '127.0.0.1');
    socket.write('GET / HTTP/1.1\r\nhost: a\r\n\r\n');
    await ended;
    expect(ran).toBe(false);
  });
});
