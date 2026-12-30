import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ValidationError,
  service,
  toList,
  type Call,
  type PathParams,
  type Handler,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

describe('The request view on the call', () => {
  // With getters of its own, each call has a hidden class of its own, which
  // V8 keeps, with the request, until its next full garbage collection.
  it('reads through getters that every call shares', async () => {
    const calls: Call[] = [];
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', (call) => {
      calls.push(call);
    });
    await app.start();
    await engine.send('GET', '/');
    await engine.send('GET', '/');
    const getters = calls.map((call) =>
      Object.values(Object.getOwnPropertyDescriptors(call)).flatMap(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        ({ get }) => get ?? [],
      ),
    );
    expect(getters[0]).toHaveLength(4);
    getters[1]?.forEach((getter, i) => {
      expect(getter).toBe(getters[0]?.[i]);
    });
  });

  const body = z.object({ name: z.string() });

  it('keeps what an interceptor put on it, on a route with schemas too', async () => {
    const engine = new FakeEngine();
    const user = (call: Call) => ({
      user: (call as Call & { user?: string }).user,
      path: call.path,
      page: call.query.get('page'),
    });
    await using app = new Application(engine)
      .intercept((call, next) => {
        Object.assign(call, { user: 'ada', path: '/changed' });
        Object.defineProperty(call, 'query', {
          value: new URLSearchParams('page=9'),
        });
        return next.handle(call);
      })
      .get('/plain', user)
      .post('/checked', { body }, user);
    await app.start();

    const seen = { user: 'ada', path: '/changed', page: '9' };
    expect((await engine.send('GET', '/plain?page=2')).body).toEqual(seen);
    const checked = await engine.send('POST', '/checked', { name: 'Ada' });
    expect(checked.body).toEqual(seen);
  });

  it('hands on what a Proxy of the call changes, also to a route with a schema', async () => {
    const engine = new FakeEngine();
    const user = (call: Call) => [
      call.headers.get('x-user'),
      { ...call }.headers.get('x-user'),
      { ...call }.input,
    ];
    const headers = new Headers({ 'x-user': 'ada' });
    await using app = new Application(engine)
      .intercept((call, next) =>
        next.handle(
          new Proxy(call, {
            get: (target, name) =>
              name === 'headers'
                ? headers
                : (Reflect.get(target, name) as unknown),
          }),
        ),
      )
      .get('/plain', user)
      .post('/checked', { body }, user);
    await app.start();
    expect((await engine.send('GET', '/plain')).body).toEqual([
      'ada',
      'ada',
      {},
    ]);
    const sent = { name: 'Ada' };
    expect((await engine.send('POST', '/checked', sent)).body).toEqual([
      'ada',
      'ada',
      { body: sent },
    ]);
  });

  it.each([
    [
      'a frozen copy',
      (call: Call) => new Proxy(Object.freeze({ ...call }), {}),
    ],
    [
      'an empty object that stands for it',
      (call: Call) =>
        new Proxy({} as Call, {
          get: (_target, name) => Reflect.get(call, name) as unknown,
        }),
    ],
  ])('gives the checked input over a Proxy of %s', async (_name, wrap) => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => next.handle(wrap(call)))
      .post('/', { body }, (call) => ({
        read: call.input,
        copied: { ...call }.input,
        own: Object.getOwnPropertyDescriptor(call, 'input')?.value as unknown,
        user: call.headers.get('x-user'),
      }));
    await app.start();
    const sent = { name: 'Ada' };
    const headers = { 'x-user': 'ada' };
    expect((await engine.send('POST', '/', sent, headers)).body).toEqual({
      read: { body: sent },
      copied: { body: sent },
      own: { body: sent },
      user: 'ada',
    });
  });

  it.each([
    [
      'hides symbols',
      (target: Call, name: string | symbol): unknown =>
        typeof name === 'symbol' ? undefined : Reflect.get(target, name),
    ],
    [
      'wraps objects',
      (target: Call, name: string | symbol): unknown => {
        const value: unknown = Reflect.get(target, name);
        return typeof value === 'object' && value !== null
          ? new Proxy(value, {})
          : value;
      },
    ],
  ])('can be passed on as a Proxy that %s', async (_name, get) => {
    const engine = new FakeEngine();
    const read = (call: Call) => ({
      path: call.path,
      page: (call as Call & { page?: number }).page,
    });
    await using app = new Application(engine)
      .intercept((call, next) => {
        if (call.query.has('page')) {
          Object.assign(call, { page: 2 });
          // Can't change, so a Proxy that gives another value throws when it is read.
          Object.defineProperty(call, 'fixed', { value: { page: 2 } });
        }
        return next.handle(new Proxy(call, { get }));
      })
      .post('/plain', read)
      .post('/checked', { body }, read);
    await app.start();
    for (const path of ['/plain', '/checked']) {
      const sent = { name: 'Ada' };
      expect((await engine.send('POST', path, sent)).body).toEqual({ path });
      expect((await engine.send('POST', `${path}?page=2`, sent)).body).toEqual({
        path,
        page: 2,
      });
    }
  });

  it('writes through a Proxy of it to a setter that an interceptor added', async () => {
    const engine = new FakeEngine();
    const write = (call: Call) => {
      const mine = call as Call & { user: string };
      mine.user = 'ada';
      return mine.user;
    };
    await using app = new Application(engine)
      .intercept((call, next) => {
        Object.defineProperty(call, 'user', {
          get(this: { stored?: string }) {
            return this.stored;
          },
          set(this: { stored?: string }, value: string) {
            this.stored = value;
          },
        });
        const refuses = call.query.has('refuse');
        return next.handle(
          new Proxy(call, refuses ? { set: () => false } : {}),
        );
      })
      .post('/plain', write)
      .post('/checked', { body }, write);
    await app.start();
    for (const path of ['/plain', '/checked']) {
      const sent = { name: 'Ada' };
      expect((await engine.send('POST', path, sent)).body, path).toBe('ada');
      await expect(
        engine.send('POST', `${path}?refuse`, sent),
        path,
      ).rejects.toThrow(TypeError);
    }
  });

  it.each([
    ['a Proxy of it', (call: Call) => new Proxy(call, {})],
    [
      'an object that inherits from it',
      (call: Call) => Object.create(call) as Call,
    ],
    ['a copy of it', (call: Call) => ({ ...call })],
  ])('can be passed on as %s', async (_name, wrap) => {
    const engine = new FakeEngine();
    const read = ({ method, query, headers, signal, input }: Call) => ({
      method,
      page: query.get('page'),
      user: headers.get('x-user'),
      aborted: signal.aborted,
      input,
    });
    await using app = new Application(engine)
      .intercept((call, next) => next.handle(wrap(call)))
      .get('/plain', read)
      .post('/checked', { body }, read);
    await app.start();

    const headers = { 'x-user': 'ada' };
    const seen = { page: '2', user: 'ada', aborted: false };
    expect(
      (await engine.send('GET', '/plain?page=2', undefined, headers)).body,
    ).toEqual({ ...seen, method: 'GET', input: {} });
    expect(
      (await engine.send('POST', '/checked?page=2', { name: 'Ada' }, headers))
        .body,
    ).toEqual({ ...seen, method: 'POST', input: { body: { name: 'Ada' } } });
  });

  it('reads method, path, params, query and headers through the engine', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/users/:id',
      ({ method, path, params, query, headers }) => ({
        method,
        path,
        params,
        page: query.get('page'),
        user: headers.get('X-User'),
      }),
    );
    await app.start();

    const response = await engine.send('GET', '/users/7?page=2', undefined, {
      'x-user': 'ada',
    });
    expect(response.body).toEqual({
      method: 'GET',
      path: '/users/7',
      params: { id: '7' },
      page: '2',
      user: 'ada',
    });
  });

  it('asks the engine once, and only when read', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/quiet', () => 'ok')
      .get('/', ({ path, method, headers }) => [
        path,
        method,
        headers.has('x'),
      ]);
    await app.start();

    await engine.send('GET', '/quiet');
    expect(engine.headerReads).toBe(0);
    await engine.send('GET', '/');
    expect(engine.headerReads).toBe(1);
  });

  it('has no params for an unmatched request', async () => {
    const engine = new FakeEngine();
    let seen: unknown;
    await using app = new Application(engine).intercept((call, next) => {
      seen = call.params;
      return next.handle(call);
    });
    await app.start();

    await engine.send('GET', '/missing');
    expect(seen).toEqual({});
  });
});

describe('A params schema', () => {
  it('converts the parameters into input.params, answering 400 under their names', async () => {
    const engine = new FakeEngine();
    await using started = new Application(engine).get(
      '/numbers/:n',
      { params: z.object({ n: z.coerce.number().int() }) },
      ({ input }) => ({ double: input.params.n * 2 }),
    );
    await started.start();
    expect((await engine.send('GET', '/numbers/21')).body).toEqual({
      double: 42,
    });
    const response = await engine.send('GET', '/numbers/x');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      title: 'Bad Request',
      detail: 'The path parameters are invalid.',
      errors: [{ path: ['n'] }],
    });
  });

  it('takes a parse function', async () => {
    const engine = new FakeEngine();
    await using started = new Application(engine).get(
      '/:id',
      {
        params: (value: unknown) => {
          if ((value as { id?: unknown }).id !== '7')
            throw new ValidationError('Only 7');
          return 7;
        },
      },
      ({ input }) => input.params,
    );
    await started.start();
    expect((await engine.send('GET', '/7')).body).toBe(7);
    expect((await engine.send('GET', '/8')).body).toMatchObject({
      errors: [{ message: 'Only 7', path: [] }],
    });
  });
});

describe('Typed path parameters', () => {
  it('works out the parameters of a path', () => {
    expectTypeOf<PathParams<'/users/:id'>>().toEqualTypeOf<{
      readonly id: string;
    }>();
    expectTypeOf<PathParams<'/shops/:shop/files/*rest/'>>().toEqualTypeOf<{
      readonly shop: string;
      readonly rest: string;
    }>();
    // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type
    expectTypeOf<keyof PathParams<'/users'>>().toEqualTypeOf<never>();
    expectTypeOf<PathParams<string>>().toEqualTypeOf<
      Readonly<Record<string, string>>
    >();
  });

  it('types the params of a function handler from its route and its groups', async () => {
    class Plain implements Handler {
      handle({ params }: Call): unknown {
        return params;
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/users/:id', ({ params }) => {
        expectTypeOf(params).toEqualTypeOf<{ readonly id: string }>();
        expectTypeOf(params).not.toHaveProperty('name');
        return params.id;
      })
      .group('/orgs/:org', (orgs) => {
        orgs.group('/teams/:team', (teams) => {
          teams.get('/members/:id', ({ params }) => {
            expectTypeOf(params).toEqualTypeOf<{
              readonly org: string;
              readonly team: string;
              readonly id: string;
            }>();
            return params;
          });
        });
      })
      // A handler typed for any route fits a route with parameters.
      .get('/shared/:id', (call: Call) => call.params.id)
      .get('/plain/:id', service(Plain))
      .get('/object/:id', { handle: ({ params }) => params.id });
    app.container.class(Plain);
    await app.start();

    expect((await engine.send('GET', '/users/7')).body).toBe('7');
    expect(
      (await engine.send('GET', '/orgs/a/teams/b/members/c')).body,
    ).toEqual({ org: 'a', team: 'b', id: 'c' });
    expect((await engine.send('GET', '/plain/1')).body).toEqual({ id: '1' });
    expect((await engine.send('GET', '/object/2')).body).toBe('2');
  });
});

describe('A query schema', () => {
  const Page = z.object({
    page: z.coerce.number().int().min(1).default(1),
    tag: z.union([z.string(), z.array(z.string())]).optional(),
  });

  it('checks the query string, repeated keys as arrays', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/posts',
      { query: Page },
      ({ input }) => input.query,
    );
    await app.start();

    expect((await engine.send('GET', '/posts')).body).toEqual({ page: 1 });
    expect((await engine.send('GET', '/posts?page=2&tag=a')).body).toEqual({
      page: 2,
      tag: 'a',
    });
    expect((await engine.send('GET', '/posts?tag=a&tag=b')).body).toEqual({
      page: 1,
      tag: ['a', 'b'],
    });
  });

  it('answers an invalid query with 400 Problem Details', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/posts',
      { query: Page },
      ({ input }) => input.query,
    );
    await app.start();

    const response = await engine.send('GET', '/posts?page=0');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      detail: 'The query string is invalid.',
      errors: [{ path: ['page'] }],
    });
  });

  it('takes a parse function', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get(
      '/n',
      {
        query: (query: unknown) => {
          const { n } = query as { n?: string };
          if (n === undefined) throw new ValidationError('n is required');
          return Number(n);
        },
      },
      ({ input }) => input.query,
    );
    await app.start();

    expect((await engine.send('GET', '/n?n=3')).body).toBe(3);
    expect((await engine.send('GET', '/n')).status).toBe(400);
  });

  it('takes one value or several for a list, with toList', async () => {
    const engine = new FakeEngine();
    const tags = z.preprocess(toList, z.array(z.string()));
    await using app = new Application(engine).get(
      '/n',
      {
        query: z.object({
          tag: tags,
          other: z.preprocess(toList, z.array(z.string()).default([])),
        }),
      },
      ({ input }) => input.query,
    );
    await app.start();

    expect((await engine.send('GET', '/n?tag=a')).body).toEqual({
      tag: ['a'],
      other: [],
    });
    expect((await engine.send('GET', '/n?tag=a&tag=b&other=c')).body).toEqual({
      tag: ['a', 'b'],
      other: ['c'],
    });
    expect((await engine.send('GET', '/n')).status).toBe(400);
  });

  it('keeps a __proto__ key as data', async () => {
    const engine = new FakeEngine();
    let query: object = {};
    await using app = new Application(engine).get(
      '/q',
      { query: (value: unknown) => value as object },
      ({ input }) => {
        query = input.query;
        return null;
      },
    );
    await app.start();

    await engine.send('GET', '/q?__proto__=a&__proto__=b&x=1');
    expect(Object.getPrototypeOf(query)).toBe(Object.prototype);
    expect(Object.keys(query)).toEqual(['__proto__', 'x']);
    expect(Object.getOwnPropertyDescriptor(query, '__proto__')?.value).toEqual([
      'a',
      'b',
    ]);
  });
});
