// Compiled by ../app/strict-returns.test.ts with strictReturns on: each
// `@ts-expect-error` marks a handler the strict check must reject, and the
// rest must compile.
import { z } from 'zod';
import { Application, reply } from '../../src/index.js';
import { FakeEngine } from '../app/fake-engine.js';

declare module '../../src/index.js' {
  interface Register {
    strictReturns: true;
  }
}

const Order = z.object({
  id: z.string(),
  note: z.string().optional(),
  items: z.array(z.object({ sku: z.string() })),
});

const found = Math.random() > 0.5;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- what this checks
const loose: any = 'a';

new Application(new FakeEngine())
  .get('/exact', () => ({ id: 'o1', items: [{ sku: 'a' }] }), {
    responses: { 200: Order },
  })
  .get('/optional', () => ({ id: 'o1', note: 'n', items: [] }), {
    responses: { 200: Order },
  })
  // @ts-expect-error: total isn't in the schema
  .get('/extra', () => ({ id: 'o1', total: 3, items: [] }), {
    responses: { 200: Order },
  })
  // @ts-expect-error: items.qty isn't in the schema
  .get('/nested', () => ({ id: 'o1', items: [{ sku: 'a', qty: 1 }] }), {
    responses: { 200: Order },
  })
  .get('/loose', () => ({ id: 'o1', anything: 1 }), {
    responses: { 200: z.looseObject({ id: z.string() }) },
  })
  .get('/record', () => ({ a: 1, b: 2 }), {
    responses: { 200: z.record(z.string(), z.number()) },
  })
  .get(
    '/union',
    () =>
      reply(
        found ? 200 : 404,
        found ? { id: 'o1', items: [] } : { why: 'gone' },
      ),
    { responses: { 200: Order, 404: z.object({ why: z.string() }) } },
  )
  .get(
    '/any',
    () => ({ ...{ id: 'o1', items: [] }, extra: loose as unknown }),
    {
      responses: {
        200: z.object({
          id: z.string(),
          items: z.array(z.unknown()),
          extra: z.unknown(),
        }),
      },
    },
  )
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- an any field
  .get('/any-field', () => ({ id: 'o1', items: [{ sku: loose }] }), {
    responses: { 200: Order },
  })
  .get('/unknown', (): unknown => ({ id: 'o1', total: 3 }), {
    responses: { 200: Order },
  });
