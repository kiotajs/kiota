import type { Request, Response } from 'express';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  Container,
  DisposedError,
  HttpError,
  type Call,
  type HttpEngine,
  type Interceptor,
  type Params,
  type RequestHandler,
} from '@kiotajs/core';
import { TestEngine, testCall } from '../src/index.js';

/** An engine on Express's request and response, as `ExpressEngine` is. */
type Express = HttpEngine<Request, Response>;

class Names {
  readonly #names = new Map([['7', 'Ada']]);
  find(id: string): string | undefined {
    return this.#names.get(id);
  }
}

class UserHandler implements RequestHandler<Express> {
  constructor(private readonly names: Names) {}
  handle({ request }: Call<Express>): unknown {
    const id = String(request.params.id);
    const name = this.names.find(id);
    if (name === undefined) throw new HttpError(404);
    return { id, name };
  }
}

describe('testCall', () => {
  it('disposes its scope and its own container with dispose()', async () => {
    const container = new Container().factory('closer', () => ({}), {
      lifetime: 'scoped',
      dispose: () => {
        closed += 1;
      },
    });
    let closed = 0;
    const call = testCall({ container });
    call.scope.get('closer');
    await call.dispose();
    await call[Symbol.asyncDispose]();
    expect(closed).toBe(1);
    expect(() => call.scope.get('closer')).toThrow(DisposedError);
    expect(container.has('closer')).toBe(true);

    const own = testCall();
    expect(own.scope.has('closer')).toBe(false);
    await own.dispose();
    expect(() => own.scope.has('closer')).toThrow(DisposedError);
  });

  it('hands a handler the request without an app', async () => {
    const handler = new UserHandler(new Names());
    await using call = testCall<Express>({
      request: { params: { id: '7' } } as unknown as Request,
    });
    expect(await handler.handle(call)).toEqual({ id: '7', name: 'Ada' });
  });

  it('defaults the request and response to empty objects', async () => {
    await using call = testCall();
    expect(call.request).toEqual({});
    expect(call.response).toEqual({});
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
    const auth: Interceptor<Express> = {
      intercept: (call, next) => {
        if (call.request.get('x-user') === undefined) throw new HttpError(401);
        return next.handle(call);
      },
    };
    await using anonymous = testCall<Express>({
      request: { get: () => undefined } as unknown as Request,
    });
    expect(() => auth.intercept(anonymous, { handle: () => 'ok' })).toThrow(
      HttpError,
    );
    await using ada = testCall<Express>({
      request: { get: () => 'ada' } as unknown as Request,
    });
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
    expect(call.param('id')).toBe('7');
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
    const show = ({
      params,
    }: Call<HttpEngine, { readonly id: string }>): string => params.id;
    await using call = testCall({ params: { id: '7' } });
    expectTypeOf(call.params).toEqualTypeOf<{ id: string }>();
    expect(show(call)).toBe('7');
    await using untyped = testCall();
    expectTypeOf(untyped.params).toEqualTypeOf<Params>();
  });

  it('gives the checked input given, to fit a handler typed for its route', async () => {
    const handler = ({
      input,
    }: Call<
      HttpEngine,
      Params,
      { readonly body: { name: string }; readonly query: { page: number } }
    >): string => `${input.body.name} ${String(input.query.page)}`;

    await using call = testCall({
      input: { body: { name: 'tea' }, query: { page: 2 } },
    });
    expectTypeOf(call.input.query.page).toEqualTypeOf<2>();
    expect(handler(call)).toBe('tea 2');
    expect(Object.isFrozen(call.input)).toBe(true);
    await using plain = testCall();
    expect(plain.input).toEqual({});
  });

  it('checks body and query as a request would', async () => {
    await using call = testCall({ body: { name: 'tea' }, query: 'page=2' });
    expect(await call.readBody(z.object({ name: z.string() }))).toEqual({
      name: 'tea',
    });
    expect(await call.readQuery(z.object({ page: z.coerce.number() }))).toEqual(
      { page: 2 },
    );
    await using invalid = testCall({ body: {}, query: 'page=x' });
    await expect(
      invalid.readBody(z.object({ name: z.string() })),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The request body is invalid.',
    });
    await expect(
      invalid.readQuery(z.object({ page: z.coerce.number() })),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The query string is invalid.',
      extensions: { errors: [{ path: ['page'] }] },
    });
  });

  it('rejects invalid input with the errors the app answers with', async () => {
    const Body = z.object({ name: z.string(), tags: z.array(z.string()) });
    const parse = (): never => {
      throw new Error('Not a note');
    };
    const body = { tags: [1] };
    const engine = new TestEngine();
    await using app = new Application(engine)
      .post('/schema', ({ readBody }) => readBody(Body))
      .post('/function', ({ readBody }) => readBody(parse))
      .get('/query', ({ readQuery }) =>
        readQuery(z.object({ page: z.coerce.number() })),
      );
    await app.start();
    await using call = testCall({ body, query: 'page=x' });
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
    await answers(
      call.readQuery(z.object({ page: z.coerce.number() })),
      engine.get('/query?page=x'),
    );
  });
});
