import { describe, expect, it } from 'vitest';
import {
  Application,
  HttpError,
  type SchemaResult,
  type StandardSchema,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

interface User {
  readonly name: string;
  readonly age: number;
}

/** A hand-written Standard Schema, standing in for Zod or Valibot. */
const userSchema: StandardSchema<User> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value): SchemaResult<User> {
      const issues: { message: string; path: (string | { key: string })[] }[] =
        [];
      const body = (value ?? {}) as Record<string, unknown>;
      if (typeof body.name !== 'string') {
        issues.push({ message: 'Expected a string', path: ['name'] });
      }
      if (typeof body.age !== 'number') {
        issues.push({ message: 'Expected a number', path: [{ key: 'age' }] });
      }
      return issues.length > 0
        ? { issues }
        : { value: body as unknown as User };
    },
  },
};

describe('call.receive', () => {
  it('returns the body checked by a Standard Schema', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', async (call) => {
      const user = await call.receive(userSchema);
      return `${user.name} is ${String(user.age)}`;
    });
    await app.start();

    expect(
      (await engine.send('POST', '/', { name: 'Ada', age: 36 })).body,
    ).toBe('Ada is 36');
  });

  it('answers 400 with each issue when the body is invalid', async () => {
    const engine = new FakeEngine();
    let handled = false;
    await using app = new Application(engine).post('/', async (call) => {
      await call.receive(userSchema);
      handled = true;
    });
    await app.start();

    expect(await engine.send('POST', '/', { name: 7 })).toEqual({
      sent: true,
      status: 400,
      headers: { 'content-type': 'application/problem+json' },
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'The request body is invalid.',
        errors: [
          { message: 'Expected a string', path: ['name'] },
          { message: 'Expected a number', path: ['age'] },
        ],
      },
    });
    expect(handled).toBe(false);
  });

  it('accepts an async Standard Schema', async () => {
    const engine = new FakeEngine();
    const later: StandardSchema<string> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) =>
          Promise.resolve(
            typeof value === 'string'
              ? { value }
              : { issues: [{ message: 'Expected text' }] },
          ),
      },
    };
    await using app = new Application(engine).post('/', (call) =>
      call.receive(later),
    );
    await app.start();

    expect((await engine.send('POST', '/', 'hi')).body).toBe('hi');
    expect((await engine.send('POST', '/', 1)).body).toMatchObject({
      errors: [{ message: 'Expected text', path: [] }],
    });
  });

  it('accepts a parse function, turning what it throws into a 400', async () => {
    const engine = new FakeEngine();
    const parseId = (body: unknown): number => {
      if (typeof body !== 'number') throw new TypeError('Expected an id');
      return body;
    };
    await using app = new Application(engine).post(
      '/',
      async (call) => (await call.receive(parseId)) + 1,
    );
    await app.start();

    expect((await engine.send('POST', '/', 41)).body).toBe(42);
    const bad = await engine.send('POST', '/', 'x');
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      errors: [{ message: 'Expected an id', path: [] }],
    });
  });

  it('keeps an HttpError a parse function throws', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', (call) =>
      call.receive(() => {
        throw new HttpError(415, 'Send JSON');
      }),
    );
    await app.start();

    expect((await engine.send('POST', '/', {})).status).toBe(415);
  });

  it('reads the body once per request', async () => {
    const engine = new FakeEngine();
    let reads = 0;
    const readBody = engine.readBody.bind(engine);
    engine.readBody = (request) => {
      reads += 1;
      return readBody(request);
    };
    await using app = new Application(engine).post('/', async (call) => {
      await call.receive(userSchema);
      return (await call.receive(userSchema)).name;
    });
    await app.start();

    expect((await engine.send('POST', '/', { name: 'Ada', age: 1 })).body).toBe(
      'Ada',
    );
    expect(reads).toBe(1);
  });
});

describe('call.receive with Zod', () => {
  it('works with a Zod schema', async () => {
    const { z } = await import('zod');
    const User = z.object({ name: z.string(), tags: z.array(z.string()) });
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', async (call) => {
      const user = await call.receive(User);
      return user.tags.length;
    });
    await app.start();

    expect(
      (await engine.send('POST', '/', { name: 'Ada', tags: ['a'] })).body,
    ).toBe(1);
    const bad = await engine.send('POST', '/', { name: 'Ada', tags: [1] });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      errors: [{ path: ['tags', 0] }],
    });
  });
});

describe('call.receive schemas', () => {
  it('validates a callable Standard Schema (like ArkType) as a schema', async () => {
    const engine = new FakeEngine();
    // Calling it returns errors instead of throwing, as ArkType does.
    const schema = Object.assign((value: unknown) => value, {
      '~standard': {
        version: 1 as const,
        vendor: 'callable',
        validate: (value: unknown): SchemaResult<string> =>
          typeof value === 'string'
            ? { value }
            : { issues: [{ message: 'Expected text' }] },
      },
    });
    await using app = new Application(engine).post('/', (call) =>
      call.receive(schema),
    );
    await app.start();

    expect((await engine.send('POST', '/', 'hi')).body).toBe('hi');
    expect((await engine.send('POST', '/', 1)).status).toBe(400);
  });

  it('answers 400 when an async parse function rejects', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', (call) =>
      call.receive(async (body) => {
        await Promise.resolve();
        if (typeof body !== 'number') throw new Error('Expected a number');
        return body;
      }),
    );
    await app.start();

    const bad = await engine.send('POST', '/', 'x');
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      errors: [{ message: 'Expected a number', path: [] }],
    });
  });
});
