import { describe, expect, it } from 'vitest';
import {
  Application,
  HttpError,
  ValidationError,
  type StandardSchema,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

type SchemaResult<T> = Awaited<
  ReturnType<StandardSchema<T>['~standard']['validate']>
>;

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

describe('call.readBody', () => {
  it('returns the body checked by a Standard Schema', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', async (call) => {
      const user = await call.readBody(userSchema);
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
      await call.readBody(userSchema);
      handled = true;
    });
    await app.start();

    expect(await engine.send('POST', '/', { name: 7 })).toEqual({
      sent: true,
      status: 400,
      headers: { 'content-type': 'application/problem+json; charset=utf-8' },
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
      call.readBody(later),
    );
    await app.start();

    expect((await engine.send('POST', '/', 'hi')).body).toBe('hi');
    expect((await engine.send('POST', '/', 1)).body).toMatchObject({
      errors: [{ message: 'Expected text', path: [] }],
    });
  });

  it('accepts a parse function, turning its ValidationError into a 400', async () => {
    const engine = new FakeEngine();
    const parseId = (body: unknown): number => {
      if (typeof body !== 'number') throw new ValidationError('Expected an id');
      return body;
    };
    await using app = new Application(engine).post(
      '/',
      async (call) => (await call.readBody(parseId)) + 1,
    );
    await app.start();

    expect((await engine.send('POST', '/', 41)).body).toBe(42);
    const bad = await engine.send('POST', '/', 'x');
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({
      errors: [{ message: 'Expected an id', path: [] }],
    });
  });

  it('lists the issues of a ValidationError', async () => {
    const engine = new FakeEngine();
    const issues = [
      { message: 'Required', path: ['items', 0, 'sku'] },
      { message: 'Too long', path: ['note'] },
    ];
    await using app = new Application(engine).post('/', (call) =>
      call.readBody(() => {
        throw new ValidationError(issues);
      }),
    );
    await app.start();
    expect(new ValidationError(issues).message).toBe('Required\nToo long');
    const { status, body } = await engine.send('POST', '/', {});
    expect(status).toBe(400);
    expect(body).toMatchObject({ errors: issues });
  });

  it('fails the request for any other error a parse function throws', async () => {
    const engine = new FakeEngine();
    const fault = new TypeError('db.host is undefined');
    await using app = new Application(engine)
      .post('/left', (call) =>
        call.readBody(() => {
          throw fault;
        }),
      )
      .group('/answered', (group) => {
        group.exception(TypeError, 500);
        group.post(
          '/',
          {
            body: () => {
              throw fault;
            },
          },
          () => 'never',
        );
      });
    await app.start();
    await expect(engine.send('POST', '/left', {})).rejects.toBe(fault);
    const { status, body } = await engine.send('POST', '/answered', {});
    expect(status).toBe(500);
    expect(body).not.toHaveProperty('errors');
  });

  it('keeps an HttpError a parse function throws', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', (call) =>
      call.readBody(() => {
        throw new HttpError(415, 'Send JSON');
      }),
    );
    await app.start();

    expect((await engine.send('POST', '/', {})).status).toBe(415);
  });

  it('reads the body once per request', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', async (call) => {
      await call.readBody(userSchema);
      return (await call.readBody(userSchema)).name;
    });
    await app.start();

    expect((await engine.send('POST', '/', { name: 'Ada', age: 1 })).body).toBe(
      'Ada',
    );
    expect(engine.bodyReads).toBe(1);
  });
});

describe('call.readBody with Zod', () => {
  it('works with a Zod schema', async () => {
    const { z } = await import('zod');
    const User = z.object({ name: z.string(), tags: z.array(z.string()) });
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', async (call) => {
      const user = await call.readBody(User);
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

describe('call.readBody schemas', () => {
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
      call.readBody(schema),
    );
    await app.start();

    expect((await engine.send('POST', '/', 'hi')).body).toBe('hi');
    expect((await engine.send('POST', '/', 1)).status).toBe(400);
  });

  it('answers 400 when an async parse function rejects', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).post('/', (call) =>
      call.readBody(async (body) => {
        await Promise.resolve();
        if (typeof body !== 'number')
          throw new ValidationError('Expected a number');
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
