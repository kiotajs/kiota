import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  HttpError,
  service,
  type Call,
  type PathParams,
  type RequestHandler,
} from '../../src/index.js';
import { testCall } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';

describe('The request view on the call', () => {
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
    expect(engine.readRequests).toBe(0);
    await engine.send('GET', '/');
    expect(engine.readRequests).toBe(1);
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

describe('call.param', () => {
  const app = (engine: FakeEngine) =>
    new Application(engine)
      .get('/users/:id', (call) => call.param('id'))
      .get('/numbers/:n', async (call) => {
        const n = await call.param('n', z.coerce.number().int());
        return { double: n * 2 };
      })
      // A handler typed for any route can ask for a name the path lacks.
      .get('/typo/:id', (call: Call) => call.param('idd'));

  it('returns the parameter as a string without a schema', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();
    expect((await engine.send('GET', '/users/7')).body).toBe('7');
  });

  it('returns the checked value with a schema', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();
    expect((await engine.send('GET', '/numbers/21')).body).toEqual({
      double: 42,
    });
  });

  it('answers 400 with the issues, under the parameter name, when the schema refuses it', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();
    const response = await engine.send('GET', '/numbers/x');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      title: 'Bad Request',
      detail: 'The path parameter "n" is invalid.',
      errors: [{ path: ['n'] }],
    });
  });

  it('answers 400 for a missing parameter', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();
    const response = await engine.send('GET', '/typo/7');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      detail: 'The path parameter "idd" is missing.',
    });
  });

  it('takes a parse function', async () => {
    const engine = new FakeEngine();
    await using started = new Application(engine).get('/:id', (call) =>
      call.param('id', (value) => {
        if (value !== '7') throw new Error('Only 7');
        return 7;
      }),
    );
    await started.start();
    expect((await engine.send('GET', '/7')).body).toBe(7);
    expect((await engine.send('GET', '/8')).body).toMatchObject({
      errors: [{ message: 'Only 7', path: ['id'] }],
    });
  });

  it('does not read inherited keys as parameters', async () => {
    await using call = testCall();
    expect(() => call.param('toString')).toThrow(HttpError);
    await expect(call.param('toString', z.string())).rejects.toThrow(HttpError);
  });
});

describe('Typed path parameters', () => {
  it('works out the parameters of a path', () => {
    expectTypeOf<PathParams<'/users/:id'>>().toEqualTypeOf<{
      readonly id: string;
    }>();
    expectTypeOf<PathParams<'/files/:name.:ext/*rest'>>().toEqualTypeOf<{
      readonly name: string;
      readonly ext: string;
      readonly rest: string;
    }>();
    expectTypeOf<PathParams<'/:id%20/:a|:b'>>().toEqualTypeOf<{
      readonly id: string;
      readonly a: string;
      readonly b: string;
    }>();
    expectTypeOf<
      PathParams<'/users/:"user-id"/:$ref_2/*"rest of"'>
    >().toEqualTypeOf<{
      readonly 'user-id': string;
      readonly $ref_2: string;
      readonly 'rest of': string;
    }>();
    expectTypeOf<PathParams<'/users{/:id}'>>().toEqualTypeOf<{
      readonly id?: string;
    }>();
    // An escaped colon is text: no parameters.
    // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type
    expectTypeOf<keyof PathParams<'/a/\\:b'>>().toEqualTypeOf<never>();
    expectTypeOf<PathParams<string>>().toEqualTypeOf<
      Readonly<Record<string, string>>
    >();
  });

  it('types the params of a function handler from its route and its groups', async () => {
    class Plain implements RequestHandler {
      handle({ params }: Call): unknown {
        return params;
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .get('/users/:id', ({ params, param }) => {
        expectTypeOf(params).toEqualTypeOf<{ readonly id: string }>();
        expectTypeOf(param('id')).toEqualTypeOf<string>();
        expectTypeOf(params).not.toHaveProperty('name');
        // @ts-expect-error The path has no parameter `idd`.
        expect(() => param('idd')).toThrow(HttpError);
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
      .get('/shared/:id', (call: Call) => call.param('id'))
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

describe('call.parseQuery', () => {
  const Page = z.object({
    page: z.coerce.number().int().min(1).default(1),
    tag: z.union([z.string(), z.array(z.string())]).optional(),
  });

  it('checks the query string, repeated keys as arrays', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/posts', ({ parseQuery }) =>
      parseQuery(Page),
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
    await using app = new Application(engine).get('/posts', ({ parseQuery }) =>
      parseQuery(Page),
    );
    await app.start();

    const response = await engine.send('GET', '/posts?page=0');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      detail: 'The query string is invalid.',
      errors: [{ path: ['page'] }],
    });
  });

  it('works on a test call, with a parse function', async () => {
    await using call = testCall({ query: 'n=3' });
    const n = await call.parseQuery((query) => {
      const { n } = query as { n?: string };
      if (n === undefined) throw new Error('n is required');
      return Number(n);
    });
    expect(n).toBe(3);
    await using empty = testCall();
    await expect(
      empty.parseQuery((query) => {
        if (!('n' in (query as object))) throw new Error('n is required');
        return 1;
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('keeps a __proto__ key as data', async () => {
    await using call = testCall({ query: '__proto__=a&__proto__=b&x=1' });
    const query = await call.parseQuery((value) => value as object);
    expect(Object.getPrototypeOf(query)).toBe(Object.prototype);
    expect(Object.keys(query)).toEqual(['__proto__', 'x']);
    expect(Object.getOwnPropertyDescriptor(query, '__proto__')?.value).toEqual([
      'a',
      'b',
    ]);
  });
});
