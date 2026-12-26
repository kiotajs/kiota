import type { Request } from 'express';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  Container,
  DisposedError,
  HttpError,
  Token,
  CallKey,
  ValidationError,
  type Handler,
  type Call,
  type Interceptor,
  type Params,
} from '@kiotajs/core';
import { TestEngine, testCall } from '../src/index.js';
import { key } from '../../core/test/keys.js';

/** An engine's key for its request, as `ExpressRequestKey` is. */
const RequestKey = new Token<Request>('Request');

class Names {
  readonly #names = new Map([['7', 'Ada']]);
  find(id: string): string | undefined {
    return this.#names.get(id);
  }
}

type UserCall = Call<{ params: { id: string } }>;

class UserHandler implements Handler<{ params: { id: string } }> {
  constructor(private readonly names: Names) {}
  handle({ params: { id } }: UserCall): unknown {
    const name = this.names.find(id);
    if (name === undefined) throw new HttpError(404);
    return { id, name };
  }
}

describe('testCall', () => {
  it('disposes its scope and its own container with dispose()', async () => {
    const container = new Container().factory(key('closer'), () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        closed += 1;
      },
    });
    let closed = 0;
    const call = testCall({ container });
    call.scope.get(key('closer'));
    await call.dispose();
    await call[Symbol.asyncDispose]();
    expect(closed).toBe(1);
    expect(() => call.scope.get(key('closer'))).toThrow(DisposedError);
    expect(container.has(key('closer'))).toBe(true);

    const own = testCall();
    expect(own.scope.has(key('closer'))).toBe(false);
    await own.dispose();
    expect(() => own.scope.has(key('closer'))).toThrow(DisposedError);
  });

  it('hands a handler the request without an app', async () => {
    const handler = new UserHandler(new Names());
    await using call = testCall({ params: { id: '7' } });
    expect(await handler.handle(call)).toEqual({ id: '7', name: 'Ada' });
  });

  it('has the call in its scope, as a request does, and no route', async () => {
    await using call = testCall({ path: '/7' });
    expect(call.scope.get(CallKey).path).toBe('/7');
    expect(call.route).toBeUndefined();
    const app = new Application(new TestEngine()).get('/:id', () => 'ok');
    const [route] = app.routes();
    await using routed = testCall(route === undefined ? {} : { route });
    expect(routed.route?.path).toBe('/:id');
  });

  it('resolves from a scope of the container given', async () => {
    class Counter {
      count = 0;
    }
    const container = new Container().class(Counter, { lifetime: 'scoped' });
    const call = testCall({ container });
    call.scope.get(Counter).count++;
    expect(call.scope.get(Counter).count).toBe(1);
    await call[Symbol.asyncDispose]();
    expect(() => call.scope.get(Counter)).toThrow();
    // The container stays open: the test owns it.
    await using other = testCall({ container });
    expect(other.scope.get(Counter).count).toBe(0);
  });

  it('validates the body as a request would', async () => {
    const Note = z.object({ text: z.string() });
    await using valid = testCall({ body: { text: 'hi' } });
    expect(await valid.readBody(Note)).toEqual({ text: 'hi' });

    await using invalid = testCall({ body: { text: 7 } });
    const error: unknown = await invalid
      .readBody(Note)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(400);
  });

  it('runs an interceptor with a stub for next', async () => {
    const auth: Interceptor = {
      intercept: (call, next) => {
        if (call.scope.get(RequestKey).get('x-user') === undefined)
          throw new HttpError(401);
        return next.handle(call);
      },
    };
    const request = (user?: string) =>
      ({ get: () => user }) as unknown as Request;
    await using anonymous = testCall();
    anonymous.scope.value(RequestKey, request());
    expect(() => auth.intercept(anonymous, { handle: () => 'ok' })).toThrow(
      HttpError,
    );
    await using ada = testCall();
    ada.scope.value(RequestKey, request('ada'));
    expect(auth.intercept(ada, { handle: () => 'ok' })).toBe('ok');
  });
});

describe('testCall request view', () => {
  it('reports what the options give', async () => {
    await using call: Call = testCall({
      method: 'POST',
      path: '/users/7',
      params: { id: '7' },
      query: { page: '2' },
      headers: { 'x-user': 'ada' },
    });
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/users/7');
    expect(call.params).toEqual({ id: '7' });
    expect(call.query.get('page')).toBe('2');
    expect(call.headers.get('X-User')).toBe('ada');
  });

  it('defaults to GET / with nothing else', async () => {
    await using call = testCall();
    expect([call.method, call.path, call.params]).toEqual(['GET', '/', {}]);
    expect([...call.query]).toEqual([]);
    expect([...call.headers]).toEqual([]);
  });
});

describe('testCall params', () => {
  it('takes the type of the params given, to fit a typed handler', async () => {
    const show = ({ params }: UserCall): string => params.id;
    await using call = testCall({ params: { id: '7' } });
    expectTypeOf(call.params).toEqualTypeOf<{ id: string }>();
    expect(show(call)).toBe('7');
    await using untyped = testCall();
    expectTypeOf(untyped.params).toEqualTypeOf<Params>();
  });

  it('gives the checked input given, to fit a handler typed for its route', async () => {
    const handler = ({
      input,
    }: Call<{
      input: { body: { name: string }; query: { page: number } };
    }>): string => `${input.body.name} ${String(input.query.page)}`;

    await using call = testCall({
      input: { body: { name: 'tea' }, query: { page: 2 } },
    });
    expectTypeOf(call.input.query.page).toEqualTypeOf<2>();
    expect(handler(call)).toBe('tea 2');
    expect(Object.isFrozen(call.input)).toBe(true);
    await using plain = testCall();
    expect(plain.input).toEqual({});
  });

  it('checks the body as a request would', async () => {
    await using call = testCall({ body: { name: 'tea' } });
    expect(await call.readBody(z.object({ name: z.string() }))).toEqual({
      name: 'tea',
    });
    await using invalid = testCall({ body: {} });
    await expect(
      invalid.readBody(z.object({ name: z.string() })),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The request body is invalid.',
    });
  });

  it('rejects invalid input with the errors the app answers with', async () => {
    const Body = z.object({ name: z.string(), tags: z.array(z.string()) });
    const parse = (): never => {
      throw new ValidationError('Not a note');
    };
    const body = { tags: [1] };
    const engine = new TestEngine();
    await using app = new Application(engine)
      .post('/schema', ({ readBody }) => readBody(Body))
      .post('/function', ({ readBody }) => readBody(parse));
    await app.start();
    await using call = testCall({ body });
    const answers = async (
      read: Promise<unknown>,
      request: Promise<{ body: unknown }>,
    ): Promise<void> => {
      const error = await read.then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).toReply().body).toEqual((await request).body);
    };
    await answers(call.readBody(Body), engine.post('/schema', { body }));
    await answers(call.readBody(parse), engine.post('/function', { body }));
  });

  it('has the client it is given', async () => {
    await using plain = testCall({ headers: { host: 'a.example' } });
    expect(plain.client).toEqual({
      address: '127.0.0.1',
      protocol: 'http',
      host: 'a.example',
    });
    await using given = testCall({ client: { address: '203.0.113.7' } });
    expect(given.client).toEqual({
      address: '203.0.113.7',
      protocol: 'http',
      host: undefined,
    });
  });
});
