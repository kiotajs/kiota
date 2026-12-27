import { afterEach, beforeEach, expect, it } from 'vitest';
import { testClient, testLogger } from '@kiotajs/testing';
import { createApp } from '../src/app.ts';
let c: any;
beforeEach(async () => {
  c = await testClient(createApp({ log: testLogger() }) as any);
});
afterEach(() => c.close());
const room = (o = {}) => ({
  name: 'Blue',
  capacity: 4,
  tags: ['tv', 'quiet'],
  accessCode: 's3cret',
  ...o,
});
const day = (h: string) => `2027-01-05T${h}:00Z`;
const problem = (r: Response, s: number) => {
  expect(r.status).toBe(s);
  expect(r.headers.get('content-type')).toContain('application/problem+json');
};
it('creates a room', async () => {
  const r = await c.post('/rooms', { json: room() });
  expect(r.status).toBe(201);
  expect(r.headers.get('location')).toBe('/rooms/1');
  expect(await r.json()).toEqual({
    id: 1,
    name: 'Blue',
    capacity: 4,
    tags: ['tv', 'quiet'],
  });
  const { tags, ...noTags } = room({ name: 'Red' });
  expect(await (await c.post('/rooms', { json: noTags })).json()).toEqual({
    id: 2,
    name: 'Red',
    capacity: 4,
    tags: [],
  });
});
it('refuses a taken name', async () => {
  await c.post('/rooms', { json: room() });
  problem(await c.post('/rooms', { json: room() }), 409);
});
it('refuses bad rooms with errors', async () => {
  for (const json of [
    room({ name: '' }),
    room({ capacity: 0 }),
    room({ capacity: 1.5 }),
    room({ capacity: '4' }),
    room({ tags: 'tv' }),
    {},
  ]) {
    const r = await c.post('/rooms', { json });
    problem(r, 400);
    expect((await r.json()).errors.length).toBeGreaterThan(0);
  }
});
it('never sends the access code', async () => {
  await c.post('/rooms', { json: room() });
  for (const p of ['/rooms', '/rooms/1']) {
    const t = await (await c.get(p)).text();
    expect(t).toContain('Blue');
    expect(t).not.toMatch(/accessCode|s3cret/);
  }
});
it('filters rooms', async () => {
  await c.post('/rooms', { json: room() });
  await c.post('/rooms', {
    json: room({ name: 'Red', capacity: 12, tags: ['tv'] }),
  });
  const names = async (q: string) =>
    (await (await c.get(`/rooms${q}`)).json()).map((r: any) => r.name);
  expect(await names('')).toEqual(['Blue', 'Red']);
  expect(await names('?minCapacity=10')).toEqual(['Red']);
  expect(await names('?tag=tv')).toEqual(['Blue', 'Red']);
  expect(await names('?tag=tv&tag=quiet')).toEqual(['Blue']);
  problem(await c.get('/rooms?minCapacity=0'), 400);
  problem(await c.get('/rooms?minCapacity=x'), 400);
});
it('gets a room, 404 or 400', async () => {
  await c.post('/rooms', { json: room() });
  expect((await (await c.get('/rooms/1')).json()).id).toBe(1);
  problem(await c.get('/rooms/9'), 404);
  const r = await c.get('/rooms/abc');
  problem(r, 400);
  expect((await r.json()).errors.length).toBeGreaterThan(0);
});
it('books a room', async () => {
  await c.post('/rooms', { json: room() });
  await c.post('/rooms', { json: room({ name: 'Red' }) });
  const book = (id: any, from: any, to: any) =>
    c.post(`/rooms/${id}/bookings`, { json: { from, to } });
  const r = await book(1, day('10:00'), day('11:00'));
  expect(r.status).toBe(201);
  const b = await r.json();
  expect(b.roomId).toBe(1);
  expect(new Date(b.from).getTime()).toBe(Date.parse(day('10:00')));
  expect(typeof b.from).toBe('string');
  problem(await book(1, day('10:30'), day('12:00')), 409);
  expect((await book(1, day('11:00'), day('12:00'))).status).toBe(201);
  expect((await book(2, day('10:30'), day('12:00'))).status).toBe(201);
  const w = await book(1, day('15:00'), day('14:00'));
  problem(w, 400);
  expect((await w.json()).errors.length).toBeGreaterThan(0);
  problem(await book(1, day('15:00'), day('15:00')), 400);
  problem(await book(1, 'tomorrow', day('15:00')), 400);
  problem(await book(9, day('10:00'), day('11:00')), 404);
  problem(await book('x', day('10:00'), day('11:00')), 400);
});
it('deletes a booking', async () => {
  await c.post('/rooms', { json: room() });
  await c.post('/rooms', { json: room({ name: 'Red' }) });
  const b = await (
    await c.post('/rooms/1/bookings', {
      json: { from: day('10:00'), to: day('11:00') },
    })
  ).json();
  problem(await c.delete(`/rooms/2/bookings/${b.id}`), 404);
  const d = await c.delete(`/rooms/1/bookings/${b.id}`);
  expect(d.status).toBe(204);
  expect(await d.text()).toBe('');
  problem(await c.delete(`/rooms/1/bookings/${b.id}`), 404);
  problem(await c.delete('/rooms/1/bookings/x'), 400);
  expect(
    (
      await c.post('/rooms/1/bookings', {
        json: { from: day('10:00'), to: day('11:00') },
      })
    ).status,
  ).toBe(201);
});
it('describes itself', async () => {
  const doc = await (await c.get('/openapi.json')).json();
  expect(doc.openapi).toMatch(/^3\.1/);
  const has = (p: string, m: string, s: string[]) => {
    const k = Object.keys(doc.paths).find(
      (x) => x.replace(/\{\w+\}/g, '{}') === p,
    )!;
    expect(Object.keys(doc.paths[k][m].responses)).toEqual(
      expect.arrayContaining(s),
    );
    return doc.paths[k][m];
  };
  expect(
    has('/rooms', 'post', ['201', '400', '409']).requestBody,
  ).toBeDefined();
  expect(
    has('/rooms', 'get', ['200', '400'])
      .parameters.map((p: any) => p.name)
      .sort(),
  ).toEqual(['minCapacity', 'tag']);
  has('/rooms/{}', 'get', ['200', '400', '404']);
  has('/rooms/{}/bookings', 'post', ['201', '400', '404', '409']);
  has('/rooms/{}/bookings/{}', 'delete', ['204', '400', '404']);
  expect(JSON.stringify(doc.paths['/rooms'].get.responses)).not.toContain(
    'accessCode',
  );
});
