import type { Request, Response } from 'express';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Container,
  DisposedError,
  HttpError,
  type Call,
  type Interceptor,
  type Params,
  type RequestHandler,
} from '@kiotajs/core';
import { testCall } from '../src/index.js';

class Names {
  readonly #names = new Map([['7', 'Ada']]);
  find(id: string): string | undefined {
    return this.#names.get(id);
  }
}

class UserHandler implements RequestHandler<Request, Response> {
  constructor(private readonly names: Names) {}
  handle({ request }: Call<Request, Response>): unknown {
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
    await using call = testCall<Request, Response>({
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
    expect(await valid.receive(Note)).toEqual({ text: 'hi' });

    await using invalid = testCall({ body: { text: 7 } });
    const error: unknown = await invalid.receive(Note).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(400);
  });

  it('runs an interceptor with a stub for next', async () => {
    const auth: Interceptor<Request, Response> = {
      intercept: (call, next) => {
        if (call.request.get('x-user') === undefined) throw new HttpError(401);
        return next.handle(call);
      },
    };
    await using anonymous = testCall<Request, Response>({
      request: { get: () => undefined } as unknown as Request,
    });
    expect(() => auth.intercept(anonymous, { handle: () => 'ok' })).toThrow(
      HttpError,
    );
    await using ada = testCall<Request, Response>({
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
    expect(await call.param('id', z.coerce.number())).toBe(7);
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
    }: Call<unknown, unknown, { readonly id: string }>): string => params.id;
    await using call = testCall({ params: { id: '7' } });
    expectTypeOf(call.params).toEqualTypeOf<{ id: string }>();
    expect(show(call)).toBe('7');
    await using untyped = testCall();
    expectTypeOf(untyped.params).toEqualTypeOf<Params>();
  });

  it('checks body and query against the input schemas of the route under test', async () => {
    const input = {
      body: z.object({ name: z.string() }),
      query: z.object({ page: z.coerce.number() }),
    };
    const handler = async ({
      receive,
      parseQuery,
    }: Call<unknown, unknown, Params, typeof input>): Promise<string> => {
      const [{ name }, { page }] = await Promise.all([receive(), parseQuery()]);
      return `${name} ${String(page)}`;
    };

    await using call = testCall({
      input,
      body: { name: 'tea' },
      query: 'page=2',
    });
    expect(await handler(call)).toBe('tea 2');
    await using invalid = testCall({ input, body: {}, query: 'page=2' });
    await expect(handler(invalid)).rejects.toThrow(HttpError);
    await using plain = testCall();
    // @ts-expect-error No input declared.
    await expect(plain.receive()).rejects.toThrow(
      'call.receive() needs a schema',
    );
  });

  it('takes the checked values of a params schema as params', async () => {
    await using call = testCall({ params: { id: 7 } });
    expectTypeOf(call.params).toEqualTypeOf<{ id: number }>();
    expect(call.params.id + 1).toBe(8);
  });
});
