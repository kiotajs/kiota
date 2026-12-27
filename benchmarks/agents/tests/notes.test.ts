import { afterEach, beforeEach, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';
import { testClient, testLogger } from '@kiotajs/testing';
import { createApp } from '../src/app.ts';
const TOKENS = JSON.stringify({
  't-ada': { name: 'ada', team: 'red', admin: true },
  't-bob': { name: 'bob', team: 'red' },
  't-cat': { name: 'cat', team: 'red' },
  't-dan': { name: 'dan', team: 'blue' },
});
let c: any, ada: any, bob: any, cat: any, dan: any;
beforeEach(async () => {
  c = await testClient(
    createApp({ log: testLogger(), config: { TOKENS } }) as any,
  );
  [ada, bob, cat, dan] = ['ada', 'bob', 'cat', 'dan'].map((n) =>
    c.with({ headers: { authorization: `Bearer t-${n}` } }),
  );
});
afterEach(() => c.close());
const problem = (r: Response, s: number) => {
  expect(r.status).toBe(s);
  expect(r.headers.get('content-type')).toContain('application/problem+json');
};
it('refuses bad settings at start', async () => {
  for (const config of [
    {},
    { TOKENS: 'nope' },
    { TOKENS: '{"a":{"name":1}}' },
    { TOKENS: '[1]' },
  ]) {
    const app: any = createApp({ log: testLogger(), config });
    let started = false;
    try {
      await app.start();
      started = true;
      await app.stop();
    } catch {}
    expect(started).toBe(false);
  }
});
it('signs in', async () => {
  expect(await (await c.get('/health')).json()).toEqual({ ok: true });
  for (const r of [
    await c.get('/notes'),
    await c.get('/audit'),
    await c.post('/notes', { json: {} }),
    await c.get('/notes', { headers: { authorization: 'Bearer x' } }),
    await c.get('/notes', { headers: { authorization: 'Bearer constructor' } }),
  ]) {
    problem(r, 401);
    expect(r.headers.get('www-authenticate')).toMatch(/^Bearer/);
  }
});
it('keeps notes by team', async () => {
  const r = await bob.post('/notes', { json: { text: 'hi' } });
  expect(r.status).toBe(201);
  const n = await r.json();
  expect(n).toEqual({ id: n.id, text: 'hi', author: 'bob' });
  await dan.post('/notes', { json: { text: 'blue' } });
  expect(
    (await (await cat.get('/notes')).json()).map((x: any) => x.text),
  ).toEqual(['hi']);
  expect(
    (await (await dan.get('/notes')).json()).map((x: any) => x.text),
  ).toEqual(['blue']);
  problem(await bob.post('/notes', { json: { text: '' } }), 400);
});
it('deletes by the rules', async () => {
  const id = (await (await bob.post('/notes', { json: { text: 'hi' } })).json())
    .id;
  problem(await dan.delete(`/notes/${id}`), 404);
  problem(await cat.delete(`/notes/${id}`), 403);
  expect((await bob.delete(`/notes/${id}`)).status).toBe(204);
  problem(await bob.delete(`/notes/${id}`), 404);
  const id2 = (
    await (await bob.post('/notes', { json: { text: 'hi' } })).json()
  ).id;
  expect((await ada.delete(`/notes/${id2}`)).status).toBe(204);
});
it('keeps users apart under load', async () => {
  await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      [ada, bob, cat, dan][i % 4].post('/notes', {
        json: { text: `${['ada', 'bob', 'cat', 'dan'][i % 4]}` },
      }),
    ),
  );
  const all = [
    ...(await (await ada.get('/notes')).json()),
    ...(await (await dan.get('/notes')).json()),
  ];
  expect(all.length).toBe(40);
  for (const n of all) expect(n.author).toBe(n.text);
});
it('sends x-request-id on every response', async () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  for (const r of [
    await c.get('/health'),
    await c.get('/notes'),
    await c.get('/nowhere'),
    await c.put('/health'),
    await bob.post('/notes', { json: { text: '' } }),
    await bob.get('/audit'),
    await bob.post('/notes', {
      body: '{',
      headers: { 'content-type': 'application/json' },
    }),
  ])
    expect(r.headers.get('x-request-id')).toMatch(uuid);
  for (const p of ['/health', '/nowhere', '/notes'])
    expect(
      (await c.get(p, { headers: { 'x-request-id': 'abc' } })).headers.get(
        'x-request-id',
      ),
    ).toBe('abc');
});
it('audits', async () => {
  const h = (id: string) => ({ headers: { 'x-request-id': id } });
  await c.get('/health', h('1'));
  await c.get('/notes', h('2'));
  await c.get('/nowhere', h('3'));
  await bob.get('/notes', h('4'));
  await bob.delete('/notes/999', h('5'));
  await bob.post('/notes', { json: { text: '' }, ...h('6') });
  problem(await bob.get('/audit', h('7')), 403);
  await new Promise((r) => setTimeout(r, 30));
  const log = await (await ada.get('/audit', h('8'))).json();
  const e = (
    requestId: string,
    method: string,
    route: any,
    status: number,
    user: any,
  ) => ({ requestId, method, route, status, user });
  expect(log.filter((x: any) => x.requestId !== '8')).toEqual([
    e('1', 'GET', '/health', 200, null),
    e('2', 'GET', '/notes', 401, null),
    e('3', 'GET', null, 404, null),
    e('4', 'GET', '/notes', 200, 'bob'),
    e('5', 'DELETE', '/notes/:id', 404, 'bob'),
    e('6', 'POST', '/notes', 400, 'bob'),
    e('7', 'GET', '/audit', 403, 'bob'),
  ]);
});
it('NotesService takes the user in its constructor and knows no HTTP', () => {
  const file = globSync('src/**/*.ts').find((f) =>
    /class NotesService/.test(readFileSync(f, 'utf8')),
  )!;
  const body = readFileSync(file, 'utf8').split('class NotesService')[1]!;
  expect(body.split('\n}')[0]).not.toMatch(/HttpError|reply\(|\bCall\b/);
});
