import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ApplicationError,
  HttpError,
  service,
  type Call,
  type RequestHandler,
  type RouteResponses,
  type Routes,
  type RoutesAt,
} from '../../src/index.js';
import type { TestRequest, TestResponse } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';

const Item = z.object({ name: z.string(), quantity: z.number() });
const Page = z.object({ page: z.coerce.number().default(1) });
const ById = z.object({ id: z.coerce.number().int() });

describe('Input schemas in route options', () => {
  it('checks a declared body before the handler, and receive() returns it typed', async () => {
    const engine = new FakeEngine();
    let handled = 0;
    await using app = new Application(engine).post(
      '/items',
      async ({ receive }) => {
        handled += 1;
        const item = await receive();
        expectTypeOf(item).toEqualTypeOf<{ name: string; quantity: number }>();
        return `${item.name} x${String(item.quantity)}`;
      },
      { body: Item },
    );
    await app.start();

    expect(
      (await engine.send('POST', '/items', { name: 'tea', quantity: 2 })).body,
    ).toBe('tea x2');
    const invalid = await engine.send('POST', '/items', { name: 'tea' });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({
      detail: 'The request body is invalid.',
      errors: [{ path: ['quantity'] }],
    });
    expect(handled).toBe(1);
  });

  it('checks a declared query, and parseQuery() returns it typed', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/items',
      async ({ parseQuery }) => {
        const query = await parseQuery();
        expectTypeOf(query).toEqualTypeOf<{ page: number }>();
        return query;
      },
      { query: Page },
    );
    await app.start();

    expect((await engine.send('GET', '/items?page=3')).body).toEqual({
      page: 3,
    });
    expect((await engine.send('GET', '/items')).body).toEqual({ page: 1 });
    expect((await engine.send('GET', '/items?page=x')).status).toBe(400);
  });

  it('checks declared params, and the handler gets their output as params', async () => {
    const engine = new FakeEngine();
    let seenByInterceptor: unknown;
    await using app = new Application(engine).get(
      '/items/:id',
      ({ params }) => {
        expectTypeOf(params).toEqualTypeOf<{ id: number }>();
        return { id: params.id, next: params.id + 1 };
      },
      {
        params: ById,
        // Typed, since an inline interceptor that isn't would have
        // TypeScript type the handler before it reads the schemas.
        intercept: [
          (call: Call, next: RequestHandler) => {
            seenByInterceptor = call.params;
            return next.handle(call);
          },
        ],
      },
    );
    await app.start();

    expect((await engine.send('GET', '/items/7')).body).toEqual({
      id: 7,
      next: 8,
    });
    // Interceptors run before the check, with the strings.
    expect(seenByInterceptor).toEqual({ id: '7' });
    const invalid = await engine.send('GET', '/items/x');
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({
      detail: 'The path parameters are invalid.',
      errors: [{ path: ['id'] }],
    });
  });

  it('gives a handler a call that keeps every member when spread', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post(
      '/items/:id',
      async (call) => {
        const copy = { ...call, extra: true };
        const item = await copy.receive(Item);
        return {
          id: copy.params.id,
          name: item.name,
          scope: 'get' in copy.scope,
        };
      },
      { params: ById },
    );
    await app.start();

    expect(
      (await engine.send('POST', '/items/7', { name: 'tea', quantity: 1 }))
        .body,
    ).toEqual({ id: 7, name: 'tea', scope: true });
  });

  it('runs interceptors before the check, so they answer first', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/items', () => 'ok', {
      body: Item,
      intercept: [
        () => {
          throw new HttpError(401);
        },
      ],
    });
    await app.start();

    expect((await engine.send('POST', '/items', {})).status).toBe(401);
  });

  it('keeps receive(schema) and parseQuery(schema) working on any route', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .post(
        '/declared',
        async ({ receive }) =>
          (await receive(z.object({ name: z.string() }))).name,
        { body: Item },
      )
      .post('/plain', async ({ receive, parseQuery }) => {
        const item = await receive(Item);
        const { page } = await parseQuery(Page);
        return `${item.name} ${String(page)}`;
      });
    await app.start();

    expect(
      (await engine.send('POST', '/declared', { name: 'tea', quantity: 1 }))
        .body,
    ).toBe('tea');
    expect(
      (await engine.send('POST', '/plain?page=2', { name: 'tea', quantity: 1 }))
        .body,
    ).toBe('tea 2');
  });

  it('refuses receive() and parseQuery() without a schema on a route that declares none', async () => {
    const engine = new FakeEngine();
    const errors: unknown[] = [];
    await using app = new Application(engine).post(
      '/',
      async ({ receive, parseQuery }) => {
        // @ts-expect-error The route declares no body.
        await receive().catch((error: unknown) => errors.push(error));
        // @ts-expect-error The route declares no query.
        await parseQuery().catch((error: unknown) => errors.push(error));
      },
    );
    await app.start();
    await engine.send('POST', '/', {});

    expect(errors).toHaveLength(2);
    expect(errors[0]).toBeInstanceOf(ApplicationError);
    expect(String(errors[0])).toContain('call.receive() needs a schema');
    expect(String(errors[1])).toContain('call.parseQuery() needs a schema');
  });

  it('accepts handlers written for a plain call on routes that declare input', async () => {
    class Plain implements RequestHandler {
      async handle({ receive }: Call): Promise<unknown> {
        return receive(Item);
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .post('/service', service(Plain), { body: Item, summary: 'Service' })
      .post('/object', { handle: () => 'object' }, { body: Item })
      .post('/function', (call: Call) => call.method, { body: Item });
    app.container.class(Plain);
    await app.start();

    const item = { name: 'tea', quantity: 1 };
    expect((await engine.send('POST', '/service', item)).body).toEqual(item);
    // A params schema changes what params holds, so these no longer fit.
    const other = new Application(new FakeEngine());
    // @ts-expect-error Plain reads params as strings.
    other.get('/service/:id', service(Plain), { params: ById });
    // @ts-expect-error The function reads params as strings.
    other.get('/function/:id', (call: Call) => call.params, { params: ById });
    expect((await engine.send('POST', '/object', item)).body).toBe('object');
    expect((await engine.send('POST', '/function', item)).body).toBe('POST');
  });

  it('refuses an input schema that is neither a Standard Schema nor a function', () => {
    const app = new Application(new FakeEngine());

    expect(() =>
      app.post('/null', () => 'x', { query: null as unknown as typeof Page }),
    ).toThrow(ApplicationError);

    expect(() =>
      app.post('/', () => 'x', {
        body: { name: 'string' } as unknown as typeof Item,
      }),
    ).toThrow(
      new ApplicationError(
        "A route's body schema must be a Standard Schema (such as a Zod schema) or a function.",
      ),
    );
  });
});

describe('app.routes()', () => {
  it('lists each route with its full path, input and documentation', () => {
    const Order = z.object({ id: z.string() });
    const app = new Application(new FakeEngine())
      .get('/health', () => 'ok', { hidden: true })
      .group(
        '/admin',
        {
          tags: ['admin'],
          responses: { 401: { description: 'Not signed in' } },
          extensions: { 'x-audience': 'staff', 'x-owner': 'ops' },
        },
        (admin) => {
          admin.group('/shops/:shopId', { tags: ['shops'] }, (shops) => {
            shops.post('/orders', () => 'created', {
              summary: 'Create an order',
              tags: ['orders', 'admin'],
              operationId: 'createOrder',
              deprecated: true,
              body: Item,
              responses: { 201: Order, 401: { description: 'Signed out' } },
              extensions: { 'x-owner': 'orders' },
              intercept: [(call, next) => next.handle(call)],
            });
          });
        },
      );

    const routes = app.routes();

    expect(routes).toEqual([
      { method: 'GET', path: '/health', hidden: true },
      {
        method: 'POST',
        path: '/admin/shops/:shopId/orders',
        summary: 'Create an order',
        tags: ['admin', 'shops', 'orders'],
        operationId: 'createOrder',
        deprecated: true,
        body: Item,
        responses: { 201: Order, 401: { description: 'Signed out' } },
        extensions: { 'x-audience': 'staff', 'x-owner': 'orders' },
      },
    ]);
    expect(Object.isFrozen(routes)).toBe(true);
    expect(Object.isFrozen(routes[1])).toBe(true);
    expect(routes[1]).not.toHaveProperty('intercept');
  });

  it("lets a route's own deprecated and hidden override its group's", () => {
    const app = new Application(new FakeEngine()).group(
      '/old',
      { deprecated: true, hidden: true },
      (old) => {
        old.get('/a', () => 'a').get('/b', () => 'b', { deprecated: false });
      },
    );

    expect(app.routes()).toEqual([
      { method: 'GET', path: '/old/a', deprecated: true, hidden: true },
      { method: 'GET', path: '/old/b', deprecated: false, hidden: true },
    ]);
  });

  it('is readable from a module, and lists routes added after it in onStart', async () => {
    const engine = new FakeEngine();
    let atStart: string[] = [];
    await using app = new Application(engine)
      .install((setup) => {
        setup.onStart(() => {
          atStart = setup.routes().map((route) => route.path);
        });
      })
      .get('/later', () => 'later');
    await app.start();

    expect(atStart).toEqual(['/later']);
  });

  it('refuses documentation of the wrong shape', () => {
    const app = new Application(new FakeEngine());
    const define = (): void => undefined;

    expect(() =>
      app.group('/a', { tags: 'admin' as unknown as string[] }, define),
    ).toThrow(
      new ApplicationError("A group's tags must be an array of strings."),
    );
    expect(() =>
      app.get('/b', () => 'b', { responses: 7 as unknown as RouteResponses }),
    ).toThrow(new ApplicationError("A route's responses must be an object."));
  });

  it('refuses a group without a function to define it', () => {
    const app = new Application(new FakeEngine());

    expect(() =>
      app.group('/g', { tags: ['g'] }, undefined as unknown as () => void),
    ).toThrow(ApplicationError);
  });
});

describe('Group prefixes in route helpers', () => {
  type ShopRoutes = Routes<TestRequest, TestResponse, '/shops/:shopId'>;

  it('types a helper with its full prefix', async () => {
    function shopOrders(shops: ShopRoutes): void {
      expectTypeOf(shops.prefix).toEqualTypeOf<'/shops/:shopId'>();
      shops.get('/orders/:orderId', ({ params }) => {
        expectTypeOf(params).toEqualTypeOf<{
          readonly shopId: string;
          readonly orderId: string;
        }>();
        return [shops.prefix, params.shopId, params.orderId];
      });
    }
    const engine = new FakeEngine();
    await using app = new Application(engine).group(
      '/shops/:shopId',
      shopOrders,
    );
    await app.start();

    expect((await engine.send('GET', '/shops/s1/orders/o2')).body).toEqual([
      '/shops/:shopId',
      's1',
      'o2',
    ]);
    expect(app.prefix).toBe('');
  });

  it('joins prefixes as the routes are joined, trailing slashes dropped', async () => {
    const engine = new FakeEngine();
    let prefix = '';
    await using app = new Application(engine).group('/api/', (api) => {
      api.group('v1', (v1) => {
        expectTypeOf(v1.prefix).toEqualTypeOf<'/api/v1'>();
        prefix = v1.prefix;
        v1.get('/ping', () => 'pong');
      });
    });
    await app.start();

    expect(prefix).toBe('/api/v1');
    expect((await engine.send('GET', '/api/v1/ping')).body).toBe('pong');
  });

  it('has RoutesAt, with the prefix first', async () => {
    expectTypeOf<RoutesAt<'/admin'>>().toEqualTypeOf<
      Routes<unknown, unknown, '/admin'>
    >();
    expectTypeOf<
      RoutesAt<'/shops/:shopId', TestRequest, TestResponse>
    >().toEqualTypeOf<ShopRoutes>();

    function settings(routes: RoutesAt<`${string}/:shopId`>): void {
      routes.get('/settings', ({ params }) => params.shopId);
    }
    const engine = new FakeEngine();
    await using app = new Application(engine).group(
      '/admin/shops/:shopId',
      (shops) => {
        settings(shops);
      },
    );
    await app.start();
    expect((await engine.send('GET', '/admin/shops/c/settings')).body).toBe(
      'c',
    );
  });

  it('types a reusable helper with a prefix pattern', async () => {
    function settings(
      routes: Routes<TestRequest, TestResponse, `${string}/:shopId`>,
    ): void {
      routes.get('/settings', ({ params }) => {
        expectTypeOf(params.shopId).toEqualTypeOf<string>();
        return params.shopId;
      });
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .group('/shops/:shopId', settings)
      .group('/admin', (admin) => admin.group('/shops/:shopId', settings));
    await app.start();

    expect((await engine.send('GET', '/shops/a/settings')).body).toBe('a');
    expect((await engine.send('GET', '/admin/shops/b/settings')).body).toBe(
      'b',
    );
  });

  it('refuses a helper typed for another prefix', () => {
    const app = new Application(new FakeEngine());
    const shopOrders = (shops: ShopRoutes): void => {
      shops.get('/', () => 'shop');
    };
    const nested = (
      shops: Routes<TestRequest, TestResponse, '/admin/shops/:shopId'>,
    ): void => {
      shops.get('/info', () => 'admin shop');
    };

    // @ts-expect-error The prefix has no :shopId.
    app.group('/stores', shopOrders);
    app.group('/admin', (admin) => {
      expectTypeOf(admin.prefix).toEqualTypeOf<'/admin'>();
      admin.group('/shops/:shopId', nested);
      // @ts-expect-error The helper wants the /admin prefix too.
      admin.group('/shops/:shopId', shopOrders);
    });
  });
});
