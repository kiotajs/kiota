import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ApplicationError,
  HttpError,
  service,
  type Call,
  type Handler,
  type RouteResponses,
  type RouteGroup,
  reply,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Item = z.object({ name: z.string(), quantity: z.number() });
const Page = z.object({ page: z.coerce.number().default(1) });
const ById = z.object({ id: z.coerce.number().int() });

describe('Input schemas in route options', () => {
  it('checks a declared body before the handler, which gets it typed as input.body', async () => {
    const engine = new FakeEngine();
    let handled = 0;
    await using app = new Application(engine).post(
      '/items',
      { body: Item },
      ({ input }) => {
        handled += 1;
        const item = input.body;
        expectTypeOf(item).toEqualTypeOf<{ name: string; quantity: number }>();
        return `${item.name} x${String(item.quantity)}`;
      },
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

  it('checks a declared query, and the handler gets it typed as input.query', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/items',
      { query: Page },
      ({ input }) => {
        expectTypeOf(input).toEqualTypeOf<{
          readonly query: { page: number };
        }>();
        return input.query;
      },
    );
    await app.start();

    expect((await engine.send('GET', '/items?page=3')).body).toEqual({
      page: 3,
    });
    expect((await engine.send('GET', '/items')).body).toEqual({ page: 1 });
    expect((await engine.send('GET', '/items?page=x')).status).toBe(400);
  });

  it('checks declared params, and the handler gets their output as input.params', async () => {
    const engine = new FakeEngine();
    let seenByInterceptor: unknown;
    await using app = new Application(engine).get(
      '/items/:id',
      {
        params: ById,
        // Typed, since an inline interceptor that isn't would have
        // TypeScript type the handler before it reads the schemas.
        interceptors: [
          (call: Call, next: Handler) => {
            seenByInterceptor = call.input;
            return next.handle(call);
          },
        ],
      },
      ({ params, input }) => {
        expectTypeOf(input.params).toEqualTypeOf<{ id: number }>();
        expectTypeOf(params).toEqualTypeOf<{ readonly id: string }>();
        return {
          id: input.params.id,
          next: input.params.id + 1,
          raw: params.id,
        };
      },
    );
    await app.start();

    expect((await engine.send('GET', '/items/7')).body).toEqual({
      id: 7,
      next: 8,
      raw: '7',
    });
    // Interceptors run before the check: no input yet.
    expect(seenByInterceptor).toEqual({});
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
      { params: ById },
      async (call) => {
        const copy = { ...call, extra: true };
        const item = await copy.readBody(Item);
        return {
          id: copy.input.params.id,
          name: item.name,
          scope: 'get' in copy.scope,
        };
      },
    );
    await app.start();

    expect(
      (await engine.send('POST', '/items/7', { name: 'tea', quantity: 1 }))
        .body,
    ).toEqual({ id: 7, name: 'tea', scope: true });
  });

  it('runs interceptors before the check, so they answer first', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post(
      '/items',
      {
        body: Item,
        interceptors: [
          () => {
            throw new HttpError(401);
          },
        ],
      },
      () => 'ok',
    );
    await app.start();

    expect((await engine.send('POST', '/items', {})).status).toBe(401);
  });

  it('keeps readBody(schema) working on any route', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .post(
        '/declared',
        { body: Item },
        async ({ readBody }) =>
          (await readBody(z.object({ name: z.string() }))).name,
      )
      .post('/plain', async ({ readBody, query }) => {
        const item = await readBody(Item);
        return `${item.name} ${query.get('page') ?? ''}`;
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

  it('gives no input for schemas a route does not declare', async () => {
    const engine = new FakeEngine();
    let seen: unknown;
    await using app = new Application(engine).post('/', ({ input }) => {
      expectTypeOf<keyof typeof input>().toEqualTypeOf<never>();
      seen = input;
      return 'ok';
    });
    await app.start();
    await engine.send('POST', '/', {});

    expect(seen).toEqual({});
  });

  it('accepts handlers written for a plain call on routes that declare input', async () => {
    class Plain implements Handler {
      async handle({ readBody }: Call): Promise<unknown> {
        return readBody(Item);
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .post(
        '/service',
        {
          body: Item,
          docs: { summary: 'Service' },
        },
        service(Plain),
      )
      .post('/object', { body: Item }, { handle: () => 'object' })
      .post('/function', { body: Item }, (call: Call) => call.method);
    app.container.class(Plain);
    await app.start();

    const item = { name: 'tea', quantity: 1 };
    expect((await engine.send('POST', '/service', item)).body).toEqual(item);
    // A params schema leaves params as strings, so these fit too.
    const other = new Application(new FakeEngine());
    other.get('/service/:id', { params: ById }, service(Plain));
    other.get('/function/:id', { params: ById }, (call: Call) => call.params);
    expect((await engine.send('POST', '/object', item)).body).toBe('object');
    expect((await engine.send('POST', '/function', item)).body).toBe('POST');
  });

  it('refuses an input schema that is neither a Standard Schema nor a function', () => {
    const app = new Application(new FakeEngine());

    expect(() =>
      app.post('/null', { query: null as unknown as typeof Page }, () => 'x'),
    ).toThrow(ApplicationError);

    expect(() =>
      app.post(
        '/',
        { body: { name: 'string' } as unknown as typeof Item },
        () => 'x',
      ),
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
      .get('/health', { docs: { hidden: true } }, () => 'ok')
      .group(
        '/admin',
        {
          responses: { 401: { description: 'Not signed in' } },
          docs: {
            tags: ['admin'],
            extensions: { 'x-audience': 'staff', 'x-owner': 'ops' },
          },
        },
        (admin) => {
          admin.group(
            '/shops/:shopId',
            { docs: { tags: ['shops'] } },
            (shops) => {
              shops.post(
                '/orders',
                {
                  body: Item,
                  responses: { 201: Order, 401: { description: 'Signed out' } },
                  interceptors: [(call, next) => next.handle(call)],
                  docs: {
                    summary: 'Create an order',
                    tags: ['orders', 'admin'],
                    operationId: 'createOrder',
                    deprecated: true,
                    extensions: { 'x-owner': 'orders' },
                  },
                },
                () => reply(201, { id: 'o1' }),
              );
            },
          );
        },
      );

    const routes = app.routes();

    expect(routes).toEqual([
      {
        method: 'GET',
        path: '/health',
        segments: [{ kind: 'literal', text: 'health' }],
        docs: { hidden: true },
      },
      {
        method: 'POST',
        path: '/admin/shops/:shopId/orders',
        segments: [
          { kind: 'literal', text: 'admin' },
          { kind: 'literal', text: 'shops' },
          { kind: 'param', name: 'shopId' },
          { kind: 'literal', text: 'orders' },
        ],
        body: Item,
        responses: { 201: Order, 401: { description: 'Signed out' } },
        docs: {
          summary: 'Create an order',
          tags: ['admin', 'shops', 'orders'],
          operationId: 'createOrder',
          deprecated: true,
          extensions: { 'x-audience': 'staff', 'x-owner': 'orders' },
        },
      },
    ]);
    expect(Object.isFrozen(routes)).toBe(true);
    expect(Object.isFrozen(routes[1])).toBe(true);
    expect(routes[1]).not.toHaveProperty('intercept');
  });

  it("lets a route's own deprecated and hidden override its group's", () => {
    const app = new Application(new FakeEngine()).group(
      '/old',
      { docs: { deprecated: true, hidden: true } },
      (old) => {
        old
          .get('/a', () => 'a')
          .get('/b', { docs: { deprecated: false } }, () => 'b');
      },
    );

    expect(app.routes()).toMatchObject([
      {
        method: 'GET',
        path: '/old/a',
        docs: { deprecated: true, hidden: true },
      },
      {
        method: 'GET',
        path: '/old/b',
        docs: { deprecated: false, hidden: true },
      },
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
    for (const [docs, message] of [
      ['admin', "A group's docs must be an object."],
      [{ tags: 'admin' }, "A group's tags must be an array of strings."],
      [{ extensions: 'x-a' }, "A group's extensions must be an object."],
    ] as const) {
      expect(() =>
        app.group('/a', { docs: docs as object }, () => undefined),
      ).toThrow(new ApplicationError(message));
    }
    expect(() =>
      app.get('/b', { responses: 7 as unknown as RouteResponses }, () => 'b'),
    ).toThrow(new ApplicationError("A route's responses must be an object."));
  });

  it('refuses a group without a function to define it', () => {
    const app = new Application(new FakeEngine());

    expect(() =>
      app.group(
        '/g',
        { docs: { tags: ['g'] } },
        undefined as unknown as () => void,
      ),
    ).toThrow(ApplicationError);
  });
});

describe('Group prefixes in route helpers', () => {
  type ShopRoutes = RouteGroup<'/shops/:shopId'>;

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

  it('types a helper for any engine with the prefix alone', async () => {
    expectTypeOf<ShopRoutes>().toEqualTypeOf<RouteGroup<'/shops/:shopId'>>();

    function settings(routes: RouteGroup<`${string}/:shopId`>): void {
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
    function settings(routes: RouteGroup<`${string}/:shopId`>): void {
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
    const nested = (shops: RouteGroup<'/admin/shops/:shopId'>): void => {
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

describe('Unknown options', () => {
  const app = (): Application<FakeEngine> => new Application(new FakeEngine());

  it('refuses a misspelled route option next to a valid one, which TypeScript misses', () => {
    let guarded = 0;
    const guard = (): string => {
      guarded += 1;
      return 'stopped';
    };
    expect(() =>
      app().get(
        '/',
        {
          intercepts: [guard],
          docs: { summary: 's' },
        },
        () => 'secret',
      ),
    ).toThrow('A route has no option "intercepts". Did you mean interceptors?');
    expect(() =>
      app().get('/', { Boddy: Item, docs: { summary: 's' } }, () => 'x'),
    ).toThrow('Did you mean body?');
    expect(guarded).toBe(0);
  });

  it('lists the options when none is close', () => {
    expect(() =>
      app().get('/', { middleware: [], docs: { summary: 's' } }, () => 'x'),
    ).toThrow(
      'A route has no option "middleware". The options are interceptors, body, query, params, bodyLimit, responses, docs.',
    );
  });

  it('says where an option that describes the route belongs', () => {
    const options = { body: Item, summary: 's' };
    expect(() => app().get('/', options, () => 'x')).toThrow(
      'A route has no option "summary". It describes the route: put it under docs, { docs: { summary: ... } }.',
    );
    const docs = { summary: 's', sumary: 's' };
    expect(() => app().get('/', { docs }, () => 'x')).toThrow(
      'A route\'s docs has no option "sumary". Did you mean summary?',
    );
    const summary = { summary: 's' };
    expect(() =>
      app().group('/a', { docs: summary as object }, () => undefined),
    ).toThrow("A group's docs has no option");
  });

  it('refuses an unknown group option', () => {
    const options = { tag: ['a'] };
    expect(() => app().group('/a', options as object, () => undefined)).toThrow(
      'A group has no option "tag". Did you mean docs.tags?',
    );
    const intercept = { interceptors: [] };
    expect(() =>
      app().group('/a', intercept as object, () => undefined),
    ).toThrow(ApplicationError);
  });
});
