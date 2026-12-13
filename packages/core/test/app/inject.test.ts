import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ApplicationError,
  Token,
  inject,
  type Call,
  type RequestHandler,
} from '../../src/index.js';
import type { TestRequest, TestResponse } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';

class Products {
  list(q: string): string[] {
    return [`product ${q}`];
  }
}

const Prefix = new Token<string>('Prefix');
const User = new Token<{ name: string }>('User');

describe('inject', () => {
  it('passes the services, then the call, to a function handler', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine).get(
      '/products/:id',
      inject([Products, Prefix], (products, prefix, call) => {
        expectTypeOf(products).toEqualTypeOf<Products>();
        expectTypeOf(prefix).toEqualTypeOf<string>();
        expectTypeOf(call.params).toEqualTypeOf<{ readonly id: string }>();
        return `${prefix}: ${products.list(call.params.id).join()}`;
      }),
    );
    app.container.class(Products).value(Prefix, 'found');
    await app.start();

    expect((await engine.send('GET', '/products/7')).body).toBe(
      'found: product 7',
    );
  });

  it('resolves from the request scope, so scoped services work', async () => {
    const engine = new FakeEngine();
    let built = 0;
    class Unit {
      readonly id = ++built;
    }
    const app = new Application(engine).get(
      '/',
      inject([Unit, Unit], (a, b) => (a === b ? a.id : 'different')),
    );
    app.container.class(Unit, { lifetime: 'scoped' });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe(1);
    expect((await engine.send('GET', '/')).body).toBe(2);
  });

  it('works for interceptors, before the call and next', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine)
      .intercept(
        inject([Prefix], (prefix, call, next) => {
          expectTypeOf(call).toEqualTypeOf<Call<TestRequest, TestResponse>>();
          call.scope.value(User, { name: prefix });
          return next.handle(call);
        }),
      )
      .declareScopeValue(User)
      .get(
        '/me',
        inject([User], (user) => user.name),
      );
    app.container.value(Prefix, 'ada');
    await app.start();

    expect((await engine.send('GET', '/me')).body).toBe('ada');
  });

  it('fails to start when an injected service is not registered', async () => {
    const engine = new FakeEngine();
    class Missing {
      readonly missing = true;
    }
    const app = new Application(engine)
      .get(
        '/',
        inject([Products, Missing], () => 'never'),
      )
      .group('/admin', (admin) =>
        admin.get(
          '/',
          inject(['config', User], () => 'never'),
          {
            intercept: [
              inject([Prefix], (_p, call, next) => next.handle(call)),
            ],
          },
        ),
      );
    app.container.class(Products);

    await expect(app.start()).rejects.toThrow(
      new ApplicationError(
        'Routes use services that are not registered: Missing, "config", Token(User), Token(Prefix).',
      ),
    );
    expect(engine.events).toEqual([]);
  });

  it("accepts the engine's request and declared scope values", async () => {
    const engine = new FakeEngine();
    const app = new Application(engine)
      .declareScopeValue(User)
      .intercept((call, next) => {
        call.scope.value(User, { name: 'grace' });
        return next.handle(call);
      })
      .get(
        '/',
        inject([engine.request, User], (request, user) => {
          expectTypeOf(request).toEqualTypeOf<TestRequest>();
          return `${request.method} ${user.name}`;
        }),
      );
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('GET grace');
  });

  it('keeps the typed return check', () => {
    const Product = z.object({ id: z.string() });
    new Application(new FakeEngine())
      .get(
        '/ok',
        inject([Products], () => ({ id: 'p1' })),
        { responses: { 200: Product } },
      )
      .get(
        '/bad',
        // @ts-expect-error: id is a number, the schema says string
        inject([Products], () => ({ id: 1 })),
        { responses: { 200: Product } },
      )
      .post(
        '/body',
        inject([Products], async (_products, call) => {
          const body = await call.receive();
          expectTypeOf(body).toEqualTypeOf<{ id: string }>();
          return body;
        }),
        { body: Product, responses: { 200: Product } },
      );
    expect(true).toBe(true);
  });

  it('gives unknown for a string or symbol key', () => {
    new Application(new FakeEngine()).get(
      '/',
      inject(['config', Symbol('s')], (config, symbol, call) => {
        expectTypeOf(config).toBeUnknown();
        expectTypeOf(symbol).toBeUnknown();
        return call.path;
      }),
    );
    expect(true).toBe(true);
  });

  it('refuses what is not a key or a function', () => {
    expect(() => inject([1] as never, () => 1)).toThrow(ApplicationError);
    expect(() => inject('x' as never, () => 1)).toThrow(ApplicationError);
    expect(() => inject([Products], 'x' as never)).toThrow(ApplicationError);
  });

  it('is a plain function a test can call with a call of its own', () => {
    const handler: RequestHandler['handle'] = inject(
      [Products],
      (products, call: Call) => products.list(call.path),
    );
    expect(typeof handler).toBe('function');
  });
});
