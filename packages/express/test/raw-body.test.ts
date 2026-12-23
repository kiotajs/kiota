import { gzipSync } from 'node:zlib';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { Application } from '@kiotajs/core';
import { testClient } from '@kiotajs/testing';
import { ExpressEngine, keepRawBody } from '../src/index.js';

const echo = (engine: ExpressEngine) =>
  new Application(engine).post('/hooks', async ({ readBody, readRawBody }) => {
    const bytes = await readRawBody();
    return {
      parsed: await readBody((body) => body),
      raw: new TextDecoder().decode(bytes),
      buffer: Buffer.isBuffer(bytes),
    };
  });

describe('call.readRawBody on Express', () => {
  it('keeps the exact bytes of a JSON body in the default app', async () => {
    await using client = await testClient(echo(new ExpressEngine()));
    const sent = '{ "id" : 1,\n "ok": true }';
    const response = await client.post('/hooks', {
      body: sent,
      headers: { 'content-type': 'application/json' },
    });
    expect(await response.json()).toEqual({
      parsed: { id: 1, ok: true },
      raw: sent,
      buffer: true,
    });
  });

  it('gives an empty Buffer for a request with no body', async () => {
    await using client = await testClient(echo(new ExpressEngine()));
    expect(await (await client.post('/hooks')).json()).toMatchObject({
      raw: '',
      buffer: true,
    });
  });

  it('gives the body express.raw() parsed', async () => {
    const app = express();
    app.use('/hooks', express.raw({ type: () => true }));
    await using client = await testClient(
      echo(new ExpressEngine({ express: app })),
    );
    const response = await client.post('/hooks', {
      body: 'a=1&b=2',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(await response.json()).toMatchObject({ raw: 'a=1&b=2' });
  });

  it('keeps bytes for the parsers of a passed app with keepRawBody', async () => {
    const app = express().use(express.urlencoded({ verify: keepRawBody }));
    await using client = await testClient(
      echo(new ExpressEngine({ express: app })),
    );
    const response = await client.post('/hooks', {
      body: 'a=1&b=2',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(await response.json()).toEqual({
      parsed: { a: '1', b: '2' },
      raw: 'a=1&b=2',
      buffer: true,
    });
  });

  it('fails the request when a passed app kept no bytes', async () => {
    const app = express().use(express.json());
    await using client = await testClient(
      echo(new ExpressEngine({ express: app })),
    );
    const response = await client.post('/hooks', { json: { id: 1 } });
    expect(response.status).toBe(500);
  });

  it('reads a body of any type, which readBody then refuses', async () => {
    const seen: string[] = [];
    const app = new Application(new ExpressEngine()).post(
      '/hooks',
      async ({ readBody, readRawBody }) => {
        seen.push(new TextDecoder().decode(await readRawBody()));
        return readBody((body) => body);
      },
    );
    await using client = await testClient(app);
    const response = await client.post('/hooks', {
      body: 'a=1&b=2',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(response.status).toBe(415);
    expect(seen).toEqual(['a=1&b=2']);
  });

  it('gives the bytes of a malformed JSON body', async () => {
    const app = new Application(new ExpressEngine()).post(
      '/hooks',
      async ({ readRawBody }) => new TextDecoder().decode(await readRawBody()),
    );
    await using client = await testClient(app);
    const response = await client.post('/hooks', {
      body: '{"id":',
      headers: { 'content-type': 'application/json' },
    });
    expect(await response.text()).toBe('{"id":');
  });

  it.each(['application/json', 'text/plain'])(
    'gives the bytes of a compressed %s body as they arrived',
    async (type) => {
      const sent = gzipSync('{"id":1}');
      const app = new Application(new ExpressEngine()).post(
        '/hooks',
        async ({ readRawBody, readBody }) => ({
          raw: Buffer.from(await readRawBody()).toString('base64'),
          body:
            type === 'application/json' ? await readBody((body) => body) : null,
        }),
      );
      await using client = await testClient(app);
      const response = await client.post('/hooks', {
        body: sent,
        headers: { 'content-type': type, 'content-encoding': 'gzip' },
      });
      expect(await response.json()).toEqual({
        raw: sent.toString('base64'),
        body: type === 'application/json' ? { id: 1 } : null,
      });
    },
  );
});
