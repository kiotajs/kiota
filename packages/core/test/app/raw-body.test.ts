import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Application, ApplicationError } from '../../src/index.js';
import type { EngineExchange } from '../../src/engine/index.js';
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

  it('rejects when the engine kept no bytes, or gives none', async () => {
    class Forgetful extends TestEngine {
      protected override exchange(
        request: TestRequest,
        response: TestResponse,
      ): EngineExchange<TestRequest, TestResponse> {
        return Object.assign(super.exchange(request, response), {
          readRawBody: () => undefined,
        });
      }
    }
    class Without extends TestEngine {
      protected override exchange(
        request: TestRequest,
        response: TestResponse,
      ): EngineExchange<TestRequest, TestResponse> {
        return Object.assign(super.exchange(request, response), {
          readRawBody: undefined,
        });
      }
    }
    for (const [engine, message] of [
      [new Forgetful(), "didn't keep"],
      [new Without(), 'gives no raw request bodies'],
    ] as const) {
      let caught: unknown;
      await using app = new Application(engine).post(
        '/',
        async ({ readRawBody }) => {
          try {
            await readRawBody();
          } catch (error) {
            caught = error;
          }
          return 'done';
        },
      );
      await app.start();
      await engine.call('POST', '/', { body: 'x' });
      expect(caught).toBeInstanceOf(ApplicationError);
      expect((caught as Error).message).toContain(message);
    }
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
