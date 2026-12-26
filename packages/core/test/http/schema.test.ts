import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TestEngine } from '@kiotajs/testing';
import {
  Application,
  ResponseValidationError,
  ValidationError,
  type Schema,
} from '../../src/index.js';
import { check } from '../../src/http/schema.js';

const Numbers = z.array(z.number());
const wrong = Array.from({ length: 150 }, () => 'x');
const refuse: Schema<unknown> = () => {
  throw new ValidationError(
    wrong.map((message, index) => ({ message, path: [index] })),
  );
};

describe('The issues of a schema', () => {
  it.each<[string, Schema<unknown>]>([
    ['a Standard Schema', Numbers],
    ['a function', refuse],
  ])('are the first 100 at most in a 400, from %s', async (_kind, body) => {
    const engine = new TestEngine();
    await using app = new Application(engine).post('/', { body }, () => 'ok');
    await app.start();
    const response = await engine.post('/', { body: wrong });
    expect(response.status).toBe(400);
    const { errors } = response.body as { errors: { path: unknown }[] };
    expect(errors).toHaveLength(100);
    expect(errors.at(-1)?.path).toEqual([99]);
  });

  it('are the first 100 at most for a response', async () => {
    const engine = new TestEngine();
    const errors: unknown[] = [];
    await using app = new Application(engine, {
      onResponseMismatch: (error) => {
        errors.push(error);
        return 'instead';
      },
    }).get('/', { responses: { 200: Numbers } }, (): unknown => wrong);
    await app.start();
    await engine.get('/');
    const [error] = errors as ResponseValidationError[];
    expect(error).toBeInstanceOf(ResponseValidationError);
    expect(error?.issues).toHaveLength(100);
  });

  it('are all given without a limit, as for configuration', async () => {
    for (const schema of [Numbers, refuse]) {
      const result = await check(wrong, schema);
      expect('issues' in result && result.issues).toHaveLength(150);
    }
  });
});
