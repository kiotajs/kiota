import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  service,
  type Call,
  type CallInput,
  type Handler,
  type HandlerFunction,
  type Params,
  type RouteGroup,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

type WithId = { params: { id: string } };
type WithName = { input: { body: { name: string } } };

class ShowUser implements Handler<WithId> {
  handle({ params }: Call<WithId>): string {
    return `user ${params.id}`;
  }
}

class RenameUser implements Handler<WithName> {
  handle({ input }: Call<WithName>): string {
    return `now ${input.body.name}`;
  }
}

const Named = z.object({ name: z.string() });

function make(): { app: Application; engine: FakeEngine } {
  const engine = new FakeEngine();
  const app = new Application(engine);
  app.container.class(ShowUser, [], { lifetime: 'singleton' });
  app.container.class(RenameUser, [], { lifetime: 'singleton' });
  return { app, engine };
}

describe('A handler typed for its route', () => {
  it('fits a route that has the fields it names', async () => {
    const { app, engine } = make();
    const show: HandlerFunction<WithId> = ({ params }) => params.id;
    app
      .get('/users/:id', service(ShowUser))
      .get('/shops/:shop/users/:id', new ShowUser())
      .get('/ids/:id', show)
      .put('/users/:id', { body: Named }, service(RenameUser));
    await app.start();
    expect((await engine.send('GET', '/users/7')).body).toBe('user 7');
    expect((await engine.send('GET', '/shops/a/users/8')).body).toBe('user 8');
    expect((await engine.send('GET', '/ids/9')).body).toBe('9');
    const renamed = await engine.send('PUT', '/users/7', { name: 'Ada' });
    expect(renamed.body).toBe('now Ada');
    await app.stop();
  });

  it('does not compile on a route without them', () => {
    const { app } = make();
    // @ts-expect-error: the path has no :id
    app.get('/users', service(ShowUser));
    // @ts-expect-error: the path has no :id
    app.get('/people', new ShowUser());
    // @ts-expect-error: the route has no body schema
    app.put('/users', service(RenameUser));
    app.put(
      '/n',
      { body: z.object({ name: z.number() }) },
      // @ts-expect-error: the schema's name is a number
      service(RenameUser),
    );
    expect(app.routes()).toHaveLength(4);
  });

  it('has the params of any path and an unknown input by default', () => {
    expectTypeOf<Call['params']>().toEqualTypeOf<Params>();
    expectTypeOf<Call['input']>().toEqualTypeOf<CallInput>();
    expectTypeOf<Call<WithId>['input']>().toEqualTypeOf<CallInput>();
    expectTypeOf<Call<WithName>['params']>().toEqualTypeOf<Params>();
  });

  it('is what a route helper for any prefix with a parameter takes', async () => {
    const { app, engine } = make();
    const orders = (group: RouteGroup<`${string}/:shopId`>): void => {
      group.get('/orders', ({ params }) => `orders of ${params.shopId}`);
    };
    app.group('/shops/:shopId', orders).group('/admin/:shopId', orders);
    // @ts-expect-error: the prefix has no :shopId
    app.group('/shops', orders);
    await app.start();
    expect((await engine.send('GET', '/admin/a/orders')).body).toBe(
      'orders of a',
    );
    await app.stop();
  });
});

describe('A route given its options last', () => {
  it('is refused, saying where they go', () => {
    const { app } = make();
    const order = "A route's options go before its handler";
    // @ts-expect-error: options go first
    expect(() => app.get('/a', () => 'a', { docs: {} })).toThrow(order);
    // @ts-expect-error: options go first
    expect(() => app.get('/a', new ShowUser(), {})).toThrow(order);
    // @ts-expect-error: options go first
    expect(() => app.get('/a', service(ShowUser), {})).toThrow(order);
    expect(() => app.get('/a', 'a' as never, () => 'a')).toThrow(
      "A route's options must be an object.",
    );
    expect(app.routes()).toEqual([]);
  });
});
