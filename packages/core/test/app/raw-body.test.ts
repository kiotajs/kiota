import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Application, ApplicationError } from '../../src/index.js';
import type { HttpExchange } from '../../src/engine/index.js';
import {
  TestEngine,
  testCall,
  type TestRequest,
  type TestResponse,
} from '@kiotajs/testing';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('call.readRawBody', () => {
  it('gives the bytes the engine kept, next to the parsed body', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).post(
      '/hooks',
      async ({ readBody, readRawBody }) => {
        const body = await readBody(z.object({ id: z.number() }));
        const bytes = await readRawBody();
        return {
          id: body.id,
          raw: text(bytes),
          same: bytes === (await readRawBody()),
        };
      },
    );
    await app.start();

    const response = await engine.call('POST', '/hooks', {
      body: { id: 1 },
      rawBody: '{ "id": 1 }',
    });
    expect(response.body).toEqual({ id: 1, raw: '{ "id": 1 }', same: true });
  });

  it('defaults to the body as a client sends it', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine).post(
      '/',
      async ({ readRawBody }) => text(await readRawBody()),
    );
    await app.start();
    expect((await engine.call('POST', '/', { body: { a: 1 } })).body).toBe(
      '{"a":1}',
    );
    expect((await engine.call('POST', '/', { body: 'plain' })).body).toBe(
      'plain',
    );
    expect((await engine.call('POST', '/', {})).body).toBe('');
  });

  it('rejects once something else read the bytes, as readBody does without a parsed value', async () => {
    const engine = new (class extends TestEngine {
      protected override exchange(
        request: TestRequest,
        response: TestResponse,
      ): HttpExchange<TestRequest, TestResponse> {
        const { body: parsed } = request;
        return Object.create(super.exchange(request, response), {
          body: { value: { parsed, bytes: undefined, decoded: false } },
        }) as HttpExchange<TestRequest, TestResponse>;
      }
    })();
    await using app = new Application(engine)
      .post('/raw', async ({ readRawBody }) => (await readRawBody()).length)
      .post('/json', ({ readBody }) => readBody((body) => body));
    await app.start();
    const headers = { 'content-type': 'application/json' };

    const raw = engine.post('/raw', { body: { a: 1 } });
    await expect(raw).rejects.toThrow(ApplicationError);
    await expect(raw).rejects.toThrow("call.readRawBody: the body's bytes");
    expect((await engine.post('/json', { body: { a: 1 } })).body).toEqual({
      a: 1,
    });
    const gone = engine.post('/json', { rawBody: '{}', headers });
    await expect(gone).rejects.toThrow("call.readBody: the body's bytes");
  });

  it('works on a testCall', async () => {
    const call = testCall({ body: { a: 1 }, rawBody: new Uint8Array([1, 2]) });
    expect([...(await call.readRawBody())]).toEqual([1, 2]);
    expect(await call.readRawBody()).toBe(await call.readRawBody());
    expect(text(await testCall({ body: { a: 1 } }).readRawBody())).toBe(
      '{"a":1}',
    );
    expect((await testCall().readRawBody()).length).toBe(0);
  });
});
