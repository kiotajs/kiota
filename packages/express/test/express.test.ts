import express from 'express';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  inject,
  Application,
  reply,
  respondsItself,
  Token,
  type Module,
  type RouteGroup,
} from '@kiotajs/core';
import { TestEngine, testClient } from '@kiotajs/testing';
import {
  ExpressRequestKey,
  ExpressResponseKey,
  type ExpressEngine,
} from '../src/index.js';
import { make } from './make.js';

describe('ExpressEngine', () => {
  it('serves routes, with the request and response in the scope', async () => {
    class Greeter {
      constructor(
        private readonly request: express.Request,
        private readonly response: express.Response,
      ) {}
      greet(): string {
        this.response.set('x-greeted', 'yes');
        return `Hello, ${String(this.request.params.name)}!`;
      }
    }
    const { app } = make();
    app.container.class(Greeter, [ExpressRequestKey, ExpressResponseKey], {
      lifetime: 'scoped',
    });
    app.get('/hello/:name', ({ scope }) => scope.get(Greeter).greet());
    await using client = await testClient(app);

    const response = await client.get('/hello/kiota');
    expect(await response.text()).toBe('Hello, kiota!');
    expect(response.headers.get('x-greeted')).toBe('yes');
  });

  it("doesn't send X-Powered-By from its own app, and leaves a given app as it is", async () => {
    await using own = await testClient(make().app.get('/', () => 'ok'));
    expect((await own.get('/')).headers.has('x-powered-by')).toBe(false);

    await using given = await testClient(
      make({ express: express() }).app.get('/', () => 'ok'),
    );
    expect((await given.get('/')).headers.get('x-powered-by')).toBe('Express');
  });

  it('sends strings as plain text unless the handler set a type', async () => {
    const { app } = make();
    app
      .get('/text', () => '<script>')
      .get(
        '/page',
        inject([ExpressResponseKey], (response) => {
          response.type('html');
          return '<p>hi</p>';
        }),
      );
    await using client = await testClient(app);

    const text = await client.get('/text');
    expect(text.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await text.text()).toBe('<script>');
    const page = await client.get('/page');
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
  });

  it('sends bytes as they are: buffers, typed arrays and ArrayBuffers', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5]);
    const { app } = make();
    app
      .get('/buffer', () => Buffer.from([1, 2]))
      .get('/uint8', () => bytes.subarray(2, 4))
      .get('/array-buffer', () => bytes.buffer)
      .get('/view', () => new DataView(bytes.buffer, 1, 2));
    await using client = await testClient(app);

    const read = async (path: string) => {
      const response = await client.get(path);
      expect(response.headers.get('content-type')).toBe(
        'application/octet-stream',
      );
      return [...new Uint8Array(await response.arrayBuffer())];
    };
    expect(await read('/buffer')).toEqual([1, 2]);
    expect(await read('/uint8')).toEqual([2, 3]);
    expect(await read('/array-buffer')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await read('/view')).toEqual([1, 2]);
  });

  it('keeps the status the handler set, with a body or none', async () => {
    const { app } = make();
    app
      .post(
        '/things',
        inject([ExpressResponseKey], (response) => {
          response.status(201);
          return { id: 1 };
        }),
      )
      .post(
        '/accepted',
        inject([ExpressResponseKey], (response) => {
          response.status(202);
        }),
      )
      .delete('/things/:id', () => undefined);
    await using client = await testClient(app);

    const made = await client.post('/things');
    expect(made.status).toBe(201);
    expect(await made.json()).toEqual({ id: 1 });
    const accepted = await client.post('/accepted');
    expect(accepted.status).toBe(202);
    expect(await accepted.text()).toBe('');
    expect((await client.delete('/things/1')).status).toBe(204);
  });

  it('is named when its keys are used on another engine, before anything is built', async () => {
    const connect = vi.fn(() => ({}));
    const app = new Application(new TestEngine()).get(
      '/',
      inject([ExpressRequestKey], (request) => request.ip),
    );
    app.container.factory(new Token('db'), connect);
    await expect(app.start()).rejects.toThrow(
      'Routes use services that are not registered:\n  - Token(express.Request), for GET /\n',
    );
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('Handlers that respond themselves', () => {
  it('answer now or later, and give onResponse hooks their status', async () => {
    const statuses: (number | undefined)[] = [];
    const { app } = make();
    app
      .onResponse((_call, { status }) => statuses.push(status))
      .get(
        '/now',
        inject([ExpressResponseKey], (response) => {
          response.status(418).send('short and stout');
        }),
      )
      .get(
        '/later',
        inject([ExpressResponseKey], (response) => {
          setTimeout(() => response.status(202).send('done later'), 20);
          return respondsItself;
        }),
      )
      .get('/returned', () => reply(201, 'made'));
    await using client = await testClient(app);

    const now = await client.get('/now');
    expect([now.status, await now.text()]).toEqual([418, 'short and stout']);
    const later = await client.get('/later');
    expect([later.status, await later.text()]).toEqual([202, 'done later']);
    await client.get('/returned');
    await client.get('/missing');
    await vi.waitFor(() => {
      expect(statuses).toEqual([418, 202, 201, 404]);
    });
  });

  it('keep the request scope open until the response is sent', async () => {
    const Tx = new Token<{ closed: boolean }>('Tx');
    const { app } = make();
    app.container.factory(Tx, () => ({ closed: false }), {
      lifetime: 'scoped',
      dispose: (tx) => {
        tx.closed = true;
      },
    });
    app.get(
      '/',
      inject([ExpressResponseKey, Tx], (response, tx) => {
        setTimeout(() => response.send(`closed=${String(tx.closed)}`), 10);
        return respondsItself;
      }),
    );
    await using client = await testClient(app);

    expect(await (await client.get('/')).text()).toBe('closed=false');
  });

  it('give onResponse hooks the time until they answered', async () => {
    const durations: number[] = [];
    const { app } = make();
    app
      .onResponse((_call, { duration }) => durations.push(duration))
      .get(
        '/',
        inject([ExpressResponseKey], (response) => {
          setTimeout(() => response.send('late'), 20);
          return respondsItself;
        }),
      );
    await using client = await testClient(app);

    await client.get('/');
    await vi.waitFor(() => {
      expect(durations).toHaveLength(1);
    });
    expect(durations[0]).toBeGreaterThanOrEqual(15);
  });

  it('are not cut by a failing onResponse hook', async () => {
    const { app, log } = make();
    const failure = new Error('hook failed');
    app
      .onResponse(() => {
        throw failure;
      })
      .get(
        '/',
        inject([ExpressResponseKey], (response) => {
          response.status(200).write('part1-');
          setTimeout(() => response.end('part2'), 20);
        }),
      );
    await using client = await testClient(app);

    expect(await (await client.get('/')).text()).toBe('part1-part2');
    await vi.waitFor(() => {
      expect(log.entries).toContainEqual(
        expect.objectContaining({ level: 'error', fields: { err: failure } }),
      );
    });
  });

  it('release the scope when the client goes away', async () => {
    const Tx = new Token<object>('Tx');
    const entered = Promise.withResolvers<undefined>();
    let disposed = false;
    const { app } = make();
    app.container.factory(Tx, () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        disposed = true;
      },
    });
    app.get('/', ({ scope }) => {
      scope.get(Tx);
      entered.resolve(undefined);
      return respondsItself; // and never does
    });
    await using client = await testClient(app);

    const gone = new AbortController();
    const request = client.get('/', { signal: gone.signal });
    await entered.promise;
    gone.abort();
    await expect(request).rejects.toThrow();
    await vi.waitFor(() => {
      expect(disposed).toBe(true);
    });
  });
});

describe('Modules and route helpers', () => {
  it("get Express's objects by key, with their types", async () => {
    function shops(routes: RouteGroup<'/admin/shops/:shopId'>): void {
      routes.get(
        '/',
        inject([ExpressRequestKey], (request, { params }) => {
          expectTypeOf(request).toEqualTypeOf<express.Request>();
          return { shop: params.shopId };
        }),
      );
    }
    const { app } = make();
    app.group('/admin/shops/:shopId', shops);
    await using client = await testClient(app);
    expect(await (await client.get('/admin/shops/s1')).json()).toEqual({
      shop: 's1',
    });
  });

  it('take the Express app as an argument, to add middleware', async () => {
    const tagged =
      (base: express.Express): Module =>
      (app) => {
        base.use((_request, response, next) => {
          response.set('x-module', 'yes');
          next();
        });
        app.get('/', () => 'ok');
      };
    const { app } = make();
    expectTypeOf(app.engine).toEqualTypeOf<ExpressEngine>();
    app.install(tagged(app.engine.express));
    await using client = await testClient(app);
    const response = await client.get('/');
    expect(response.headers.get('x-module')).toBe('yes');
  });
});
