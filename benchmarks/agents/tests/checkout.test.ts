import { afterEach, beforeEach, expect, it } from 'vitest';
import { testClient, testLogger } from '@kiotajs/testing';
import { createApp } from '../src/app.ts';
import { MemoryDb } from '../src/db.ts';
let c: any, db: MemoryDb, open: boolean;
const close = async () => {
  if (open) {
    open = false;
    await c.close();
  }
};
beforeEach(async () => {
  db = new MemoryDb({ tea: 5, cup: 1 });
  c = await testClient(createApp(db, { log: testLogger() }) as any);
  open = true;
});
afterEach(close);
const problem = (r: Response, s: number) => {
  expect(r.status).toBe(s);
  expect(r.headers.get('content-type')).toContain('application/problem+json');
};
const line = (cart: string, sku: string, quantity: any) =>
  c.post(`/carts/${cart}/lines`, { json: { sku, quantity } });
const stock = async (s: string) =>
  (await (await c.get(`/stock/${s}`)).json()).quantity;
it('adds lines', async () => {
  const r = await line('a', 'tea', 2);
  expect(r.status).toBe(201);
  expect(await r.json()).toEqual({
    cart: 'a',
    lines: [{ sku: 'tea', quantity: 2 }],
  });
  expect((await (await line('a', 'cup', 1)).json()).lines).toHaveLength(2);
  problem(await line('a', 'nope', 1), 404);
  for (const q of [0, 1.5, 'x']) problem(await line('a', 'tea', q), 400);
});
it('checks out', async () => {
  await line('a', 'tea', 2);
  await line('a', 'cup', 1);
  const r = await c.post('/carts/a/checkout');
  expect(r.status).toBe(201);
  const o = await r.json();
  expect(typeof o.order).toBe('string');
  expect(o).toEqual({
    order: o.order,
    cart: 'a',
    lines: [
      { sku: 'tea', quantity: 2 },
      { sku: 'cup', quantity: 1 },
    ],
  });
  expect(await (await c.get(`/orders/${o.order}`)).json()).toEqual(o);
  expect(await stock('tea')).toBe(3);
  expect(await stock('cup')).toBe(0);
  problem(await c.post('/carts/a/checkout'), 409);
  problem(await line('a', 'tea', 1), 409);
  problem(await c.post('/carts/zz/checkout'), 404);
  problem(await c.get('/orders/zz'), 404);
  problem(await c.get('/stock/zz'), 404);
});
it('changes nothing when stock is short', async () => {
  await line('a', 'tea', 2);
  await line('a', 'cup', 2);
  problem(await c.post('/carts/a/checkout'), 409);
  expect(await stock('tea')).toBe(5);
  expect(db.log.at(-1)).toBe('rollback');
  expect((await line('a', 'tea', 1)).status).toBe(201);
});
it('checkout is one transaction, and writes only in transactions', async () => {
  await line('a', 'tea', 2);
  await line('a', 'cup', 1);
  db.log.length = 0;
  await c.post('/carts/a/checkout');
  expect(db.log.filter((l) => l === 'begin')).toHaveLength(1);
  expect(
    db.log.filter((l) => l.startsWith('tx put')).length,
  ).toBeGreaterThanOrEqual(4);
  await line('b', 'tea', 1);
  expect(db.log.filter((l) => l.startsWith('db put'))).toEqual([]);
});
it('reads open no transaction', async () => {
  db.log.length = 0;
  await c.get('/stock/tea');
  await c.get('/orders/x');
  expect(db.log).toEqual([]);
});
it('concurrent checkouts sell the last cup once', async () => {
  for (const x of ['a', 'b', 'd', 'e']) await line(x, 'cup', 1);
  const s = await Promise.all(
    ['a', 'b', 'd', 'e'].map(
      async (x) => (await c.post(`/carts/${x}/checkout`)).status,
    ),
  );
  expect(s.sort()).toEqual([201, 409, 409, 409]);
  expect(await stock('cup')).toBe(0);
});
it('concurrent lines all stay', async () => {
  await Promise.all(Array.from({ length: 6 }, () => line('a', 'tea', 1)));
  const { lines } = await (await line('a', 'cup', 1)).json();
  expect(lines.reduce((n: number, l: any) => n + l.quantity, 0)).toBe(7);
});
it('closes the database once, last', async () => {
  await line('a', 'tea', 1);
  await close();
  expect(db.log.filter((l) => l === 'close')).toHaveLength(1);
  expect(db.log.at(-1)).toBe('close');
});
