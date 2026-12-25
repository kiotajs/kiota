import { describe, expect, it } from 'vitest';
import {
  Application,
  CallKey,
  ContainerBuildError,
  inject,
  reply,
  type Call,
  type RouteInfo,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

describe('call.route', () => {
  it('is the route as app.routes() lists it, everywhere a call is', async () => {
    const engine = new FakeEngine();
    const seen = new Map<string, RouteInfo | undefined>();
    await using app = new Application(engine)
      .intercept((call, next) => {
        seen.set('interceptor', call.route);
        return next.handle(call);
      })
      .exception(RangeError, (_error, call) => {
        seen.set('exception handler', call.route);
        return reply(400);
      })
      .onResponse((call) => {
        seen.set('hook', call.route);
      })
      .group('/users', { docs: { tags: ['users'] } }, (users) => {
        users.get('/:id', { docs: { summary: 'A user' } }, (call) => {
          seen.set('handler', call.route);
          throw new RangeError();
        });
      });
    await app.start();
    await engine.send('GET', '/users/7');

    const [route] = app.routes();
    expect(route?.path).toBe('/users/:id');
    expect(route?.docs).toEqual({ tags: ['users'], summary: 'A user' });
    expect(Object.fromEntries(seen)).toEqual({
      interceptor: route,
      handler: route,
      'exception handler': route,
      hook: route,
    });
    expect(seen.get('handler')).toBe(route);
  });

  it('is undefined when no route matches', async () => {
    const engine = new FakeEngine();
    const seen: unknown[] = [];
    await using app = new Application(engine)
      .onResponse((call) => {
        seen.push(call.route);
      })
      .get('/', () => 'home');
    await app.start();
    await engine.send('GET', '/nowhere');
    expect(seen).toEqual([undefined]);
  });

  it('lets an interceptor go by what the route says of itself', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) =>
        call.route?.docs.security?.length === 0
          ? next.handle(call)
          : reply(401),
      )
      .get('/open', { docs: { security: [] } }, () => 'open')
      .get('/closed', () => 'closed');
    await app.start();
    expect((await engine.send('GET', '/open')).status).toBe(200);
    expect((await engine.send('GET', '/closed')).status).toBe(401);
    expect((await engine.send('GET', '/nowhere')).status).toBe(401);
  });
});

describe('CallKey', () => {
  it('gives scoped services the call', async () => {
    class Tenant {
      constructor(private readonly call: Call) {}
      name(): string {
        return this.call.headers.get('x-tenant') ?? 'none';
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', ({ scope }) =>
      scope.get(Tenant).name(),
    );
    app.container.class(Tenant, [CallKey], { lifetime: 'scoped' });
    await app.start();
    const response = await engine.send('GET', '/', undefined, {
      'x-tenant': 'acme',
    });
    expect(response.body).toBe('acme');
  });

  it('is only for scoped services', async () => {
    class Tenants {
      constructor(readonly call: Call) {}
    }
    const app = new Application(new FakeEngine());
    app.container.class(Tenants, [CallKey], { lifetime: 'singleton' });
    await expect(app.start()).rejects.toThrow(ContainerBuildError);
  });

  it('is the call the request started with, without its input', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post(
      '/',
      { body: (value: unknown) => String(value) },
      inject([CallKey], (first, call) => ({
        first: first.input,
        input: call.input,
        same: first.scope === call.scope,
      })),
    );
    await app.start();
    expect((await engine.send('POST', '/', 'hi')).body).toEqual({
      first: {},
      input: { body: 'hi' },
      same: true,
    });
  });
});
