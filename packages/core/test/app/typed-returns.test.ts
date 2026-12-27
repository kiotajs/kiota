import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  HttpError,
  reply,
  respondsItself,
  service,
  type Call,
  type Handler,
  type RouteGroup,
} from '../../src/index.js';
import type { BodyProblem } from '../../src/app/routing/body-problem.js';
import type { JsonOf } from '../../src/app/routing/check-return.js';
import { FakeEngine } from './fake-engine.js';

// Type checks: each `@ts-expect-error` marks a handler whose return doesn't
// fit the route's `responses`. The routes are never started.

const Order = z.object({
  id: z.string(),
  placedAt: z.iso.datetime(),
  note: z.string().optional(),
});
const Created = z.object({ id: z.string() });

interface OrderRow {
  id: string;
  placedAt: Date;
  note?: string | undefined;
}
const row: OrderRow = { id: 'o1', placedAt: new Date(0) };

const app = () => new Application(new FakeEngine());

describe('Typed handler returns', () => {
  it('checks a plain value against the 200 schema, as JSON', () => {
    app()
      .get('/ok', { responses: { 200: Order } }, () => row)
      .get('/async', { responses: { 200: Order } }, () => Promise.resolve(row))
      .get(
        '/bad',
        { responses: { 200: Order } },
        // @ts-expect-error: id is a number, the schema says string
        () => ({ id: 1, placedAt: 'now' }),
      )
      .get(
        '/missing',
        { responses: { 200: Order, 404: { description: 'No such order' } } },
        // @ts-expect-error: placedAt is missing
        () => Promise.resolve({ id: 'o1' }),
      );
    expect(true).toBe(true);
  });

  it('checks reply(status, body) against that status', () => {
    app()
      .post('/created', { responses: { 201: Created } }, () =>
        reply(201, { id: 'o1' }),
      )
      .post(
        '/wrong',
        { responses: { 201: Created } },
        // @ts-expect-error: 201's body must be { id: string }
        () => reply(201, { id: 1 }),
      )
      .post(
        '/described',
        { responses: { 201: Created, 404: { description: 'No such cart' } } },
        () => reply(404, { why: 1 }),
      )
      .post('/dynamic', { responses: { 201: Created } }, () =>
        reply(Number('201'), { id: 1 }),
      )
      .post('/empty', { responses: { 201: Created } }, () => reply(204));
    expect(true).toBe(true);
  });

  it('refuses a body with a success the route doesn’t document', () => {
    const responses = { 201: Created, 404: { description: 'No such cart' } };
    app()
      // @ts-expect-error: a plain value is sent with 200
      .post('/plain', { responses }, () => ({ id: 'o1' }))
      // @ts-expect-error: 202 isn't documented
      .post('/accepted', { responses }, () => reply(202, 'anything'))
      // @ts-expect-error: the route says it sends nothing
      .delete('/:id', { responses: { 204: {} } }, () => row)
      .post('/nothing', { responses }, () => {
        // Sent as a 204.
      })
      .post('/error', { responses }, () => reply(409, { why: 1 }))
      .post('/bytes', { responses }, () => new Uint8Array([1]))
      .get('/errors-only', { responses: { 404: {} } }, () => row);
    expect(true).toBe(true);
  });

  it('checks a success the route doesn’t list against its default', () => {
    app()
      .get('/ok', { responses: { 201: Order, default: Created } }, () => row)
      .get('/described', { responses: { 201: Order, default: {} } }, () => 1)
      .get('/alone', { responses: { default: Order } }, () => 1)
      .get('/errors', { responses: { 404: {}, default: {} } }, () => 1)
      // @ts-expect-error: it fits neither
      .get('/bad', { responses: { 201: Created, default: Order } }, () => 1);
    expect(true).toBe(true);
  });

  it('takes a status written as a string', () => {
    app()
      .get('/200', { responses: { '200': Order } }, () => row)
      .get('/201', { responses: { '201': Order } }, () => reply(201, row))
      // @ts-expect-error: a plain value is sent with 200
      .get('/plain', { responses: { '201': Order } }, () => row)
      // @ts-expect-error: the body is a number
      .get('/body', { responses: { '200': Order } }, () => 1);
    expect(true).toBe(true);
  });

  it('checks a body whose fields are all optional', () => {
    const body: { id?: string } = {};
    app()
      .get('/ok', { responses: { 200: Created.partial() } }, () => body)
      // @ts-expect-error: id may be missing
      .get('/bad', { responses: { 200: Created } }, () => body);
    expect(true).toBe(true);
  });

  it('names what doesn’t fit', () => {
    expectTypeOf<
      BodyProblem<
        { cart: { items: { quantity: string; name: string }[] }; extra: 1 },
        { cart: { items: { quantity: number; name: string }[]; total: number } }
      >
    >().toEqualTypeOf<
      "cart.items[].quantity: can't be a string" | 'cart.total: is missing'
    >();
    expectTypeOf<
      BodyProblem<
        { a: string | null; b?: string; c: 'x' | 'y'; d: number[]; e: 1 },
        { a: string; b: string; c: 'x'; d: string; e: { id: string } }
      >
    >().toEqualTypeOf<
      | "a: can't be null"
      | 'b: may be missing'
      | "c: can't be 'y'"
      | "d: can't be an array"
      | "e: can't be 1"
    >();
    expectTypeOf<
      BodyProblem<Record<string, { n: string }>, Record<string, { n: number }>>
    >().toEqualTypeOf<"[key].n: can't be a string">();
    expectTypeOf<
      BodyProblem<string, { id: string }>
    >().toEqualTypeOf<"the body: can't be a string">();
  });

  it('says which field is unknown', () => {
    expectTypeOf<
      BodyProblem<{ a: unknown; b?: unknown }, { a: string; b?: string }>
    >().toEqualTypeOf<'a: is unknown' | 'b: is unknown'>();
  });

  it('is vaguer about unions, tuples and types that hold themselves', () => {
    interface Tree {
      name: string;
      kids: Tree[];
    }
    interface Wrong {
      name: number;
      kids: Wrong[];
    }
    expectTypeOf<
      BodyProblem<
        { kind: 'a'; x: string },
        { kind: 'a'; x: number } | { kind: 'b' }
      >
    >().toEqualTypeOf<'the body: fits none of the objects the schema takes'>();
    expectTypeOf<
      BodyProblem<[string, string], [string, number]>
    >().toEqualTypeOf<'the body does not fit the schema'>();
    expectTypeOf<"name: can't be a number">().toExtend<
      BodyProblem<Wrong, Tree>
    >();
  });

  it('checks each branch a handler can take', () => {
    app()
      .get(
        '/:id',
        { responses: { 200: Order, 201: Created } },
        ({ params }) => {
          if (params.id === 'gone') throw new HttpError(404);
          if (params.id === 'new') return reply(201, { id: 'o2' });
          if (params.id === 'none') return undefined;
          if (params.id === 'file') return respondsItself;
          if (params.id === 'error') return new HttpError(500);
          return row;
        },
      )
      .get(
        '/branch/:id',
        { responses: { 200: Order, 201: Created } },
        // @ts-expect-error: one branch sends a 201 body that doesn't fit
        ({ params }) => (params.id === 'new' ? reply(201, 'o2') : row),
      );
    expect(true).toBe(true);
  });

  it('leaves unchecked what it can’t know', () => {
    class OrderHandler implements Handler {
      handle(): unknown {
        return { id: 1 };
      }
    }
    app()
      .get('/unknown', { responses: { 200: Order } }, (): unknown => ({
        id: 1,
      }))
      .get('/service', { responses: { 200: Order } }, service(OrderHandler))
      .get('/binary', { responses: { 200: Order } }, () => new Uint8Array([1]))
      .get('/undocumented', () => ({ id: 1 }))
      .get(
        '/no-schema',
        { responses: { 200: { description: 'An order' } } },
        () => ({ id: 1 }),
      );
    expect(true).toBe(true);
  });

  it('checks what a handler service returns', () => {
    class Good implements Handler {
      handle() {
        return row;
      }
    }
    class Bad implements Handler {
      handle() {
        return { id: 1 };
      }
    }
    app()
      .get('/good', { responses: { 200: Order } }, service(Good))
      // @ts-expect-error: the service's handle returns the wrong body
      .get('/bad', { responses: { 200: Order } }, service(Bad));
    expect(true).toBe(true);
  });

  it('checks handler objects and routes added from another file', () => {
    function orders(routes: RouteGroup<'/admin'>): void {
      routes
        .get('/orders/:id', { responses: { 200: Order } }, () => row)
        // @ts-expect-error: the body is a string
        .get('/orders/:id/raw', { responses: { 200: Order } }, () => 'o1');
    }
    const handler = {
      handle: (call: Call) => ({ id: call.path, placedAt: 'now' }),
    };
    const wrong = { handle: (call: Call) => ({ id: call.path.length }) };
    app()
      .group('/admin', orders)
      .get('/object', { responses: { 200: Order } }, handler)
      // @ts-expect-error: the object's handle returns the wrong body
      .get('/wrong-object', { responses: { 200: Order } }, wrong);
    expect(true).toBe(true);
  });

  it('types a body as JSON sends it', () => {
    expectTypeOf<JsonOf<OrderRow>>().toEqualTypeOf<{
      id: string;
      placedAt: string;
      note?: string;
    }>();
    expectTypeOf<JsonOf<{ at: Date[]; run: () => void }>>().toEqualTypeOf<{
      at: string[];
    }>();
  });

  it('types reply with its status and body', () => {
    expectTypeOf(reply(201, { id: 'o1' }).status).toEqualTypeOf<201>();
    expectTypeOf(reply(201, { id: 'o1' }).body).toEqualTypeOf<{
      id: string;
    }>();
  });
  /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment -- any is what these check */
  it('types any, unknown, tuples, array holes and toJSON(key) as JSON does', () => {
    class Money {
      constructor(readonly cents: number) {}
      toJSON(key: string): string {
        return `${key}:${String(this.cents)}`;
      }
    }
    expectTypeOf<JsonOf<{ a: any; u: unknown }>>().toEqualTypeOf<{
      a: any;
      u: unknown;
    }>();
    expectTypeOf<JsonOf<{ t: readonly [number, Date] }>>().toEqualTypeOf<{
      t: [number, string];
    }>();
    expectTypeOf<JsonOf<(number | undefined | (() => void))[]>>().toEqualTypeOf<
      (number | null)[]
    >();
    expectTypeOf<JsonOf<{ m: Money; 0: string }>>().toEqualTypeOf<{
      m: string;
      0: string;
    }>();
  });

  it('checks those against the schema without false errors', () => {
    const loose: any = 1;
    const opaque: unknown = 1;
    const bag: object = {};
    app()
      .get('/any', { responses: { 200: z.object({ a: z.number() }) } }, () => ({
        a: loose,
      }))
      .get(
        '/unknown',
        { responses: { 200: z.object({ a: z.unknown() }) } },
        () => ({ a: opaque }),
      )
      .get(
        '/tuple',
        {
          responses: {
            200: z.object({ t: z.tuple([z.number(), z.string()]) }),
          },
        },
        () => ({ t: [1, 'a'] as [number, string] }),
      )
      .get(
        '/tuple-bad',
        {
          responses: {
            200: z.object({ t: z.tuple([z.number(), z.number()]) }),
          },
        },
        // @ts-expect-error: the tuple's second item is a string, not a number
        () => ({ t: [1, 'a'] as [number, string] }),
      )
      .get(
        '/object',
        { responses: { 200: z.record(z.string(), z.unknown()) } },
        () => bag,
      )
      .get(
        '/holes',
        { responses: { 200: z.array(z.number()) } },
        // @ts-expect-error: an undefined item is sent as null
        () => [1, undefined],
      );
    expect(true).toBe(true);
  });

  /* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment */

  it('lets a handler of a route without a 200 respond itself', () => {
    const responses = { 201: Created };
    app()
      .get('/itself', { responses }, () => respondsItself)
      .get('/later', { responses }, async () => {
        await Promise.resolve();
        return respondsItself;
      })
      .get('/either', { responses }, () => {
        if (Math.random() > 0.5) return respondsItself;
        return reply(201, { id: 'o1' });
      });
    expect(true).toBe(true);
  });

  it('checks each thing a handler that is not async may return', () => {
    const flag = Math.random() > 0.5;
    const Problem = z.object({ why: z.string() });
    const ok = { 200: Created, 404: Problem };
    const created = { 201: Created, 404: Problem };
    app()
      .get('/a', { responses: ok }, () => {
        if (flag) return new HttpError(404);
        return { id: 'o1' };
      })
      .get('/b', { responses: ok }, () =>
        flag ? { id: 'o1' } : reply(404, { why: 'gone' }),
      )
      .get('/c', { responses: created }, () => {
        if (flag) return new HttpError(404);
        return reply(201, { id: 'o1' });
      })
      .get(
        '/d',
        { responses: ok },
        // @ts-expect-error: the 404 has no `why`
        () => (flag ? { id: 'o1' } : reply(404, { wy: 'gone' })),
      )
      .get(
        '/e',
        { responses: ok },
        // @ts-expect-error: the plain value's id is a number
        () => (flag ? { id: 1 } : reply(404, { why: 'gone' })),
      )
      .get(
        '/f',
        { responses: created },
        // @ts-expect-error: a plain value is a 200, which isn't documented
        () => (flag ? new HttpError(400) : { id: 'o1' }),
      );
    expect(true).toBe(true);
  });

  it('lets each body of a reply with a union status fit one of them', () => {
    const found = Math.random() > 0.5;
    const responses = {
      200: z.object({ id: z.string() }),
      404: z.object({ why: z.string() }),
    };
    app()
      .get('/pair', { responses }, () =>
        reply(found ? 200 : 404, found ? { id: 'o1' } : { why: 'gone' }),
      )
      .get(
        '/neither',
        { responses },
        // @ts-expect-error: { why: 1 } fits neither status
        () => reply(found ? 200 : 404, found ? { id: 'o1' } : { why: 1 }),
      );
    expect(true).toBe(true);
  });
});
