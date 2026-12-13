// Compiled with fixture.ts by ../app/strict-returns.test.ts, which checks
// that each error below names the extra fields up front. No
// `@ts-expect-error`s: the test reads the errors.
import { z } from 'zod';
import { Application } from '../../src/index.js';
import { FakeEngine } from '../app/fake-engine.js';

const Product = z.strictObject({
  id: z.string(),
  product: z.object({ name: z.string() }),
  variants: z.array(z.object({ sku: z.string() })),
});

new Application(new FakeEngine())
  .get(
    '/one',
    () => ({ id: 'p1', product: { name: 'n', handle: 'h' }, variants: [] }),
    { responses: { 200: Product } },
  )
  .get(
    '/two',
    () => ({
      id: 'p1',
      product: { name: 'n' },
      variants: [{ sku: 'a', stock: 1 }],
      total: 3,
    }),
    { responses: { 200: Product } },
  )
  .get('/wrong', () => ({ id: 1, product: { name: 'n' }, variants: [] }), {
    responses: { 200: Product },
  });
