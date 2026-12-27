import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { testClient, testLogger } from '@kiotajs/testing';
import { createApp } from '../src/app.ts';
const secret = 'open-sesame';
let c: any, open: boolean;
const close = async () => {
  if (open) {
    open = false;
    await c.close();
  }
};
beforeEach(async () => {
  c = await testClient(
    createApp({ log: testLogger(), config: { WEBHOOK_SECRET: secret } }) as any,
  );
  open = true;
});
afterEach(close);
const problem = (r: Response, s: number) => {
  expect(r.status).toBe(s);
  expect(r.headers.get('content-type')).toContain('application/problem+json');
};
const sign = (b: string) =>
  createHmac('sha256', secret).update(b).digest('hex');
const hook = (body: string, sig: string | null = sign(body)) =>
  c.post('/webhooks', {
    body,
    headers: {
      'content-type': 'application/json',
      ...(sig === null ? {} : { 'x-signature': sig }),
    },
  });
const send = (id: string, type = 'a', data: unknown = { n: 1 }) =>
  hook(JSON.stringify({ id, type, data }, null, 2));
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
async function listen(q = '') {
  const r = await c.get(`/events${q}`);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  const s = {
    r,
    text: '',
    done: false,
    error: undefined as unknown,
    cancel: () => reader.cancel(),
  };
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        s.text += value;
      }
      s.done = true;
    } catch (e) {
      s.error = e;
    }
  })();
  await sleep(40);
  return s;
}
it('refuses to start without a secret', async () => {
  for (const config of [{}, { WEBHOOK_SECRET: 'short' }]) {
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
it('accepts signed webhooks once', async () => {
  const r = await send('1');
  expect(r.status).toBe(202);
  expect(await r.json()).toEqual({ accepted: true });
  const again = await send('1');
  expect(again.status).toBe(202);
  expect(await again.json()).toEqual({ accepted: false });
  expect((await (await c.get('/stats')).json()).accepted).toBe(1);
});
it('checks signatures before the body', async () => {
  const ok = JSON.stringify({ id: '1', type: 'a', data: 1 });
  problem(await hook(ok, null), 401);
  problem(await hook(ok, sign(`${ok} `)), 401);
  problem(await hook(ok, 'zz'), 401);
  problem(await hook('{', 'zz'), 401);
  problem(await hook('{}', null), 401);
});
it('refuses wrong signed bodies', async () => {
  problem(await hook('{'), 400);
  problem(await hook('{}'), 400);
  problem(await hook(JSON.stringify({ id: '', type: 'a', data: 1 })), 400);
});
it('takes 5 MB', async () => {
  expect((await send('big', 'a', 'x'.repeat(4_500_000))).status).toBe(202);
  problem(await send('huge', 'a', 'x'.repeat(6_000_000)), 413);
});
it('streams events', async () => {
  const all = await listen(),
    some = await listen('?type=b'),
    two = await listen('?type=b&type=c');
  expect(all.r.headers.get('content-type')).toContain('text/event-stream');
  expect(all.text.startsWith(': connected')).toBe(true);
  await send('1', 'a', { n: 1 });
  await send('2', 'b', 'x\ny');
  await send('2', 'b');
  await send('3', 'c');
  await sleep(60);
  const events = (s: any) =>
    s.text.split('\n\n').filter((e: string) => e.includes('event:'));
  expect(events(all)).toHaveLength(3);
  expect(events(some)).toHaveLength(1);
  expect(events(two)).toHaveLength(2);
  expect(events(all)[0].trim().split('\n').sort()).toEqual([
    'data: {"n":1}',
    'event: a',
    'id: 1',
  ]);
  await all.cancel();
  await some.cancel();
  await two.cancel();
});
it('counts listeners', async () => {
  const a = await listen(),
    b = await listen();
  expect((await (await c.get('/stats')).json()).listeners).toBe(2);
  await a.cancel();
  await sleep(80);
  expect((await (await c.get('/stats')).json()).listeners).toBe(1);
  await b.cancel();
});
it('ready', async () => {
  expect(await (await c.get('/ready')).json()).toEqual({ ready: true });
});
it('ends streams at stop', async () => {
  const a = await listen(),
    b = await listen();
  const t = Date.now();
  await close();
  expect(Date.now() - t).toBeLessThan(1500);
  await sleep(30);
  expect([a.done, b.done, a.error, b.error]).toEqual([
    true,
    true,
    undefined,
    undefined,
  ]);
});
