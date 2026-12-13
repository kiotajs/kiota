import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  HttpError,
  reply,
  responded,
  service,
  type Call,
  type JsonOf,
  type RequestHandler,
  type RoutesAt,
} from '../../src/index.js';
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
      .get('/ok', () => row, { responses: { 200: Order } })
      .get('/async', () => Promise.resolve(row), {
        responses: { 200: Order },
      })
      // @ts-expect-error: id is a number, the schema says string
      .get('/bad', () => ({ id: 1, placedAt: 'now' }), {
        responses: { 200: Order },
      })
      // @ts-expect-error: placedAt is missing
      .get('/missing', () => Promise.resolve({ id: 'o1' }), {
        responses: { 200: Order, 404: { description: 'No such order' } },
      });
    expect(true).toBe(true);
  });

  it('checks reply(status, body) against that status', () => {
    app()
      .post('/created', () => reply(201, { id: 'o1' }), {
        responses: { 201: Created },
      })
      // @ts-expect-error: 201's body must be { id: string }
      .post('/wrong', () => reply(201, { id: 1 }), {
        responses: { 201: Created },
      })
      .post('/undocumented', () => reply(202, 'anything'), {
        responses: { 201: Created },
      })
      .post('/described', () => reply(404, { why: 1 }), {
        responses: { 201: Created, 404: { description: 'No such cart' } },
      })
      .post('/dynamic', () => reply(Number('201'), { id: 1 }), {
        responses: { 201: Created },
      })
      .post('/empty', () => reply(204), { responses: { 201: Created } });
    expect(true).toBe(true);
  });

  it('checks each branch a handler can take', () => {
    app()
      .get(
        '/:id',
        ({ params }) => {
          if (params.id === 'gone') throw new HttpError(404);
          if (params.id === 'new') return reply(201, { id: 'o2' });
          if (params.id === 'none') return undefined;
          if (params.id === 'file') return responded;
          if (params.id === 'error') return new HttpError(500);
          return row;
        },
        { responses: { 200: Order, 201: Created } },
      )
      .get(
        '/branch/:id',
        // @ts-expect-error: one branch sends a 201 body that doesn't fit
        ({ params }) => (params.id === 'new' ? reply(201, 'o2') : row),
        { responses: { 200: Order, 201: Created } },
      );
    expect(true).toBe(true);
  });

  it('leaves unchecked what it can’t know', () => {
    class OrderHandler implements RequestHandler {
      handle(): unknown {
        return { id: 1 };
      }
    }
    app()
      .get('/unknown', (): unknown => ({ id: 1 }), {
        responses: { 200: Order },
      })
      .get('/service', service(OrderHandler), { responses: { 200: Order } })
      .get('/binary', () => new Uint8Array([1]), {
        responses: { 200: Order },
      })
      .get('/undocumented', () => ({ id: 1 }))
      .get('/no-schema', () => ({ id: 1 }), {
        responses: { 200: { description: 'An order' } },
      });
    expect(true).toBe(true);
  });

  it('checks handler objects and routes added from another file', () => {
    function orders(routes: RoutesAt<'/admin'>): void {
      routes
        .get('/orders/:id', () => row, { responses: { 200: Order } })
        // @ts-expect-error: the body is a string
        .get('/orders/:id/raw', () => 'o1', { responses: { 200: Order } });
    }
    const handler = {
      handle: (call: Call) => ({ id: call.path, placedAt: 'now' }),
    };
    const wrong = { handle: (call: Call) => ({ id: call.path.length }) };
    app()
      .group('/admin', orders)
      .get('/object', handler, { responses: { 200: Order } })
      // @ts-expect-error: the object's handle returns the wrong body
      .get('/wrong-object', wrong, { responses: { 200: Order } });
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
});
