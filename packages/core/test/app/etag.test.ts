import { describe, expect, it } from 'vitest';
import { TestResponseKey } from '@kiotajs/testing';
import {
  Application,
  etag,
  inject,
  reply,
  respondsItself,
  type HandlerLike,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

/** Send `GET /`, answered by `handler` behind `etag()`, with these headers. */
async function ask(handler: HandlerLike, headers = {}, method = 'GET') {
  const engine = new FakeEngine();
  await using app = new Application(engine)
    .intercept(etag())
    .get('/', handler)
    .post('/', handler);
  await app.start();
  return await engine.send(method as 'GET', '/', undefined, headers);
}

const tagOf = async (handler: HandlerLike) =>
  (await ask(handler)).headers.etag as string;

describe('etag', () => {
  it('sends a tag of the body, and a 304 to a request that has it', async () => {
    const list = () => ({ products: [{ id: 1 }] });
    const first = await ask(list);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ products: [{ id: 1 }] });
    const tag = first.headers.etag as string;
    expect(tag).toMatch(/^W\/"[\w-]{27}"$/);

    for (const sent of [tag, tag.slice(2), `"a,b", ${tag}`, '*']) {
      const again = await ask(list, { 'if-none-match': sent });
      expect(again.status, sent).toBe(304);
      expect(again.body, sent).toBeUndefined();
      expect(again.headers, sent).toMatchObject({ etag: tag });
      expect(again.headers, sent).not.toHaveProperty('content-type');
    }
    expect((await ask(list, { 'if-none-match': '"other"' })).status).toBe(200);
    expect(await tagOf(() => ({ products: [] }))).not.toBe(tag);
  });

  it('tags text and bytes, and answers HEAD', async () => {
    const text = await tagOf(() => 'hello');
    expect(await tagOf(() => new TextEncoder().encode('hello'))).toBe(text);
    expect(await tagOf(() => new TextEncoder().encode('hello').buffer)).toBe(
      text,
    );
    const head = await ask(() => 'hello', { 'if-none-match': text }, 'HEAD');
    expect(head.status).toBe(304);
  });

  it('keeps a reply’s own tag and headers', async () => {
    const versioned = () =>
      reply(200, 'v7', {
        ETag: '"7"',
        'cache-control': 'max-age=5',
        'content-language': 'en',
        'content-location': '/products/7',
        'content-security-policy': "default-src 'none'",
      });
    expect((await ask(versioned)).headers).toMatchObject({ etag: '"7"' });
    const again = await ask(versioned, { 'if-none-match': 'W/"7"' });
    expect(again.status).toBe(304);
    expect(again.headers).toEqual({
      etag: '"7"',
      'cache-control': 'max-age=5',
      'content-location': '/products/7',
      'content-security-policy': "default-src 'none'",
    });
  });

  it.each<[string, HandlerLike]>([
    [
      'the call',
      (call) => {
        call.setHeader('ETag', '"7"');
        return 'v7';
      },
    ],
    [
      'a copy of the call',
      (call) => {
        ({ ...call }).setHeader('ETag', '"7"');
        return 'v7';
      },
    ],
  ])('keeps a tag set on %s', async (_what, handler) => {
    const first = await ask(handler);
    expect(first).toMatchObject({ status: 200, body: 'v7' });
    const again = await ask(handler, { 'if-none-match': '"7"' });
    expect(again.status).toBe(304);
    for (const { headers } of [first, again]) {
      expect(new Headers(headers as Record<string, string>).get('etag')).toBe(
        '"7"',
      );
    }
  });

  it('sees a tag through a copy of the call an interceptor passed on', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => next.handle({ ...call }))
      .intercept(etag())
      .get('/', (call) => {
        call.setHeader('etag', '"7"');
        return 'v7';
      });
    await app.start();
    const headers = { 'if-none-match': '"7"' };
    expect((await engine.send('GET', '/', undefined, headers)).status).toBe(
      304,
    );
  });

  it.each<[string, HandlerLike, string?]>([
    ['another method', () => 'x', 'POST'],
    ['another status', () => reply(203, 'x')],
    ['no body', () => undefined],
    ['a reply without a body', () => reply(200)],
    ['a stream', () => new Blob(['x']).stream()],
  ])('leaves %s alone', async (_what, handler, method) => {
    const answer = await ask(handler, { 'if-none-match': '*' }, method);
    expect(answer.status).not.toBe(304);
    expect(answer.headers).not.toHaveProperty('etag');
  });

  it('leaves a response the handler sends itself alone', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).intercept(etag()).get(
      '/',
      inject([TestResponseKey], (response) => {
        response.status = 200;
        response.body = 'sent';
        response.sent = true;
        return respondsItself;
      }),
    );
    await app.start();
    expect((await engine.send('GET', '/')).headers).not.toHaveProperty('etag');
  });
});
