import { describe, expect, it } from 'vitest';
import { inject, Application, HttpError, reply } from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';
import { TestResponseKey } from '@kiotajs/testing';

class DbError extends Error {}
class NotFoundError extends Error {}
class UserNotFoundError extends NotFoundError {}
class ConflictError extends Error {}

describe('Exception handlers', () => {
  it('answers mapped errors, the most specific class winning', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(NotFoundError, (error) =>
        reply(404, `missing: ${error.message}`),
      )
      .exception(UserNotFoundError, (error, { path }) =>
        reply(404, `no user: ${error.message} (${path})`),
      )
      .get('/thing', () => {
        throw new NotFoundError('thing');
      })
      .get('/user', () => {
        throw new UserNotFoundError('7');
      });
    await app.start();

    expect((await engine.send('GET', '/thing')).body).toBe('missing: thing');
    expect((await engine.send('GET', '/user')).body).toBe('no user: 7 (/user)');
  });

  it('lets a handler answer with an HttpError, and leaves unmapped errors to the engine', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(ConflictError, (error) => {
        throw new HttpError(409, error.message);
      })
      .get('/conflict', () => {
        throw new ConflictError('already exists');
      })
      .get('/boom', () => {
        throw new Error('boom');
      });
    await app.start();

    const conflict = await engine.send('GET', '/conflict');
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ detail: 'already exists' });
    await expect(engine.send('GET', '/boom')).rejects.toThrow('boom');
  });

  it('can replace the Problem Details response, the 404 included', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).exception(HttpError, (error) =>
      reply(error.status, { error: error.title }),
    );
    await app.start();

    expect(await engine.send('GET', '/missing')).toEqual({
      sent: true,
      status: 404,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: { error: 'Not Found' },
    });
  });

  it('runs after the interceptors, which see the original error', async () => {
    const engine = new FakeEngine();
    const seen: unknown[] = [];
    await using app = new Application(engine)
      .exception(NotFoundError, () => reply(404, 'mapped'))
      .intercept(async (call, next) => {
        try {
          return await next.handle(call);
        } catch (error) {
          seen.push(error);
          throw error;
        }
      })
      .get('/', () => {
        throw new NotFoundError('x');
      });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('mapped');
    expect(seen[0]).toBeInstanceOf(NotFoundError);
  });

  it('refuses a second handler for the same class', () => {
    const app = new Application(new FakeEngine()).exception(
      NotFoundError,
      () => undefined,
    );
    expect(() => app.exception(NotFoundError, () => undefined)).toThrow(
      'An exception handler for NotFoundError is already registered.',
    );
  });
});

describe('Errors once the response has begun', () => {
  it('rethrows an HttpError thrown after the response began, for the engine to cut', async () => {
    const engine = new FakeEngine();
    let mapped = false;
    await using app = new Application(engine)
      .exception(HttpError, () => {
        mapped = true;
        return 'mapped';
      })
      .get(
        '/',
        inject([TestResponseKey], (response) => {
          response.sent = true; // as if the handler started writing
          throw new HttpError(404);
        }),
      );
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow(HttpError);
    expect(mapped).toBe(false);
  });
});

describe('Exception handlers that send nothing', () => {
  it('rethrows the error when the handler returns nothing and sent nothing', async () => {
    const engine = new FakeEngine();
    const logged: unknown[] = [];
    await using app = new Application(engine)
      .exception(DbError, (error) => {
        logged.push(error);
      })
      .get('/', () => {
        throw new DbError('down');
      });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('down');
    expect(logged).toHaveLength(1);
  });

  it('accepts a handler that responded itself', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(DbError, (_error, { scope }) => {
        const response = scope.get(TestResponseKey);
        response.sent = true;
        response.body = 'handled';
      })
      .get('/', () => {
        throw new DbError('down');
      });
    await app.start();

    expect((await engine.send('GET', '/')).body).toBe('handled');
  });
});

describe('Exception handlers for HttpError', () => {
  it('fall back to Problem Details for the errors they return nothing for', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(HttpError, (error) =>
        error.status === 404 ? 'custom 404' : undefined,
      )
      .get('/teapot', () => {
        throw new HttpError(418, 'short and stout');
      });
    await app.start();

    expect(await engine.send('GET', '/teapot')).toEqual({
      sent: true,
      status: 418,
      headers: { 'content-type': 'application/problem+json; charset=utf-8' },
      body: {
        type: 'about:blank',
        title: "I'm a Teapot",
        status: 418,
        detail: 'short and stout',
      },
    });
  });

  it("send a plain value with the error's status", async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).exception(HttpError, (error) =>
      error.status === 404 ? 'custom 404' : undefined,
    );
    await app.start();

    expect(await engine.send('GET', '/missing')).toEqual({
      sent: true,
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      body: 'custom 404',
    });
  });

  it('keep the status a reply gives', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).exception(HttpError, () =>
      reply(410, 'gone'),
    );
    await app.start();

    expect((await engine.send('GET', '/missing')).status).toBe(410);
  });

  it('answer an HttpError another handler threw, and fall back for it too', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(DbError, () => {
        throw new HttpError(503);
      })
      .exception(HttpError, () => undefined)
      .get('/', () => {
        throw new DbError('down');
      });
    await app.start();

    const response = await engine.send('GET', '/');
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ title: 'Service Unavailable' });
  });
});

describe('Errors thrown by exception handlers', () => {
  it('maps them too', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(DbError, () => {
        throw new NotFoundError('gone');
      })
      .exception(NotFoundError, (error) => reply(404, error.message))
      .get('/', () => {
        throw new DbError('down');
      });
    await app.start();

    expect(await engine.send('GET', '/')).toEqual({
      sent: true,
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      body: 'gone',
    });
  });

  it('uses each handler once, so a handler rethrowing its own class reaches the engine', async () => {
    const engine = new FakeEngine();
    let calls = 0;
    await using app = new Application(engine)
      .exception(DbError, (error) => {
        calls += 1;
        throw error;
      })
      .get('/', () => {
        throw new DbError('down');
      });
    await app.start();

    await expect(engine.send('GET', '/')).rejects.toThrow('down');
    expect(calls).toBe(1);
  });
  it('answers a returned HttpError as a thrown one, from handlers, interceptors and exception handlers', async () => {
    const engine = new FakeEngine();
    const seen: unknown[] = [];
    await using app = new Application(engine)
      .intercept(async (call, next) => {
        try {
          return await next.handle(call);
        } catch (error) {
          seen.push(error);
          throw error;
        }
      })
      .exception(ConflictError, () => new HttpError(409, 'taken'))
      .get('/handler', () => new HttpError(403))
      .get('/mapped', () => {
        throw new ConflictError('x');
      })
      .get('/route', { interceptors: [() => new HttpError(401)] }, () => 'ok');
    await app.start();

    const forbidden = await engine.send('GET', '/handler');
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({ title: 'Forbidden', status: 403 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(HttpError);
    const conflict = await engine.send('GET', '/mapped');
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ detail: 'taken' });
    expect((await engine.send('GET', '/route')).status).toBe(401);
  });

  it('maps an error class to a status with exception(type, status)', async () => {
    const engine = new FakeEngine();
    const seen: unknown[] = [];
    await using app = new Application(engine)
      .exception(NotFoundError, 404)
      .onResponse((_call, info) => {
        seen.push(info.error);
      })
      .get('/user', () => {
        throw new UserNotFoundError('No user 7');
      })
      .get('/odd', () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw Object.create(NotFoundError.prototype) as object;
      });
    await app.start();

    const missing = await engine.send('GET', '/user');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'No user 7',
    });
    expect(seen[0]).toBeInstanceOf(UserNotFoundError);
    expect(await engine.send('GET', '/odd')).toMatchObject({ status: 404 });
  });

  it('sends no detail for a server error status', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(DbError, 503)
      .get('/db', () => {
        throw new DbError('connect ECONNREFUSED 10.0.0.5:5432');
      });
    await app.start();

    expect((await engine.send('GET', '/db')).body).toEqual({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
    });
  });

  it('keeps HttpErrors from a handler for a base class such as Error', async () => {
    const engine = new FakeEngine();
    const handled: unknown[] = [];
    await using app = new Application(engine)
      .exception(Error, (error) => {
        handled.push(error);
        return reply(500, { error: 'internal' });
      })
      .get('/teapot', () => {
        throw new HttpError(418, 'short and stout');
      })
      .get('/boom', () => {
        throw new DbError('boom');
      });
    await app.start();

    expect(await engine.send('GET', '/missing')).toMatchObject({
      status: 404,
      body: { title: 'Not Found' },
    });
    expect(await engine.send('GET', '/teapot')).toMatchObject({
      status: 418,
      body: { detail: 'short and stout' },
    });
    expect(await engine.send('GET', '/boom')).toMatchObject({
      status: 500,
      body: { error: 'internal' },
    });
    expect(handled).toHaveLength(1);
  });

  it('gives an HttpError subclass to the handler for HttpError', async () => {
    class GoneError extends HttpError {
      constructor() {
        super(410);
      }
    }
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(HttpError, (error) => ({ custom: error.status }))
      .get('/gone', () => {
        throw new GoneError();
      });
    await app.start();

    expect(await engine.send('GET', '/gone')).toMatchObject({
      status: 410,
      body: { custom: 410 },
    });
  });

  it('sends the type and title given with exception(type, status, options)', async () => {
    const engine = new FakeEngine();
    const type = 'https://example.com/problems/no-user';
    await using app = new Application(engine)
      .exception(NotFoundError, 404, { type, title: 'No such user' })
      .group('/admin', (admin) =>
        admin
          .exception(DbError, 503, { type: 'urn:problem:db' })
          .get('/db', () => {
            throw new DbError('connect ECONNREFUSED 10.0.0.5:5432');
          }),
      )
      .get('/user', () => {
        throw new UserNotFoundError('No user 7');
      });
    await app.start();

    expect((await engine.send('GET', '/user')).body).toEqual({
      type,
      title: 'No such user',
      status: 404,
      detail: 'No user 7',
    });
    expect((await engine.send('GET', '/admin/db')).body).toEqual({
      type: 'urn:problem:db',
      title: 'Service Unavailable',
      status: 503,
    });
  });

  it('refuses problem options it cannot use', () => {
    const app = new Application(new FakeEngine());
    const add = app.exception.bind(app) as (...args: unknown[]) => unknown;
    expect(() => add(NotFoundError, 404, { typ: 'urn:x' })).toThrow(
      'An exception has no option "typ". Did you mean type?',
    );
    expect(() => add(NotFoundError, 404, { type: 7 })).toThrow(
      "An exception's type must be a string.",
    );
    expect(() => add(NotFoundError, 404, 'urn:x')).toThrow(
      "An exception's options must be an object.",
    );
    expect(() => add(NotFoundError, () => 'x', { type: 'urn:x' })).toThrow(
      'exception takes options only with a status',
    );
  });

  it('refuses a status that is not an error status', () => {
    const app = new Application(new FakeEngine());
    for (const status of [200, 302, 600, 404.5]) {
      expect(() => app.exception(NotFoundError, status)).toThrow(
        /status from 400 to 599/,
      );
    }
  });
});

describe('HttpError headers', () => {
  it('are sent with the Problem Details response', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/me', () => {
      throw new HttpError(401, undefined, {
        headers: {
          'www-authenticate': 'Bearer realm="api"',
          'Content-Type': 'text/plain',
        },
      });
    });
    await app.start();

    const response = await engine.send('GET', '/me');
    expect(response.status).toBe(401);
    expect(response.headers).toEqual({
      'www-authenticate': 'Bearer realm="api"',
      'content-type': 'application/problem+json; charset=utf-8',
    });
    expect(new HttpError(429).headers).toEqual({});
  });
});

describe('Exception handlers on groups', () => {
  const app = (engine: FakeEngine) =>
    new Application(engine)
      .exception(UserNotFoundError, () => reply(404, 'app: user'))
      .exception(DbError, () => reply(503, 'app: db'))
      .group('/admin', (admin) =>
        admin
          .exception(NotFoundError, () => reply(404, 'admin: missing'))
          .exception(ConflictError, () => {
            throw new DbError();
          })
          .get('/user', () => {
            throw new UserNotFoundError();
          })
          .get('/db', () => {
            throw new DbError();
          })
          .get('/conflict', () => {
            throw new ConflictError();
          })
          .group('/deep', (deep) =>
            deep
              .exception(UserNotFoundError, () => reply(410, 'deep: user'))
              .get('/user', () => {
                throw new UserNotFoundError();
              })
              .get('/other', () => {
                throw new NotFoundError();
              }),
          ),
      )
      .get('/user', () => {
        throw new UserNotFoundError();
      })
      .get('/missing', () => {
        throw new NotFoundError();
      });

  it('answer the errors of their routes, before the app’s, even less specific ones', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();

    expect((await engine.send('GET', '/admin/user')).body).toBe(
      'admin: missing',
    );
    expect((await engine.send('GET', '/user')).body).toBe('app: user');
  });

  it('leave to the enclosing groups and the app what they have no handler for', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();

    expect((await engine.send('GET', '/admin/db')).body).toBe('app: db');
    expect((await engine.send('GET', '/admin/deep/user')).body).toBe(
      'deep: user',
    );
    expect((await engine.send('GET', '/admin/deep/other')).body).toBe(
      'admin: missing',
    );
    await expect(engine.send('GET', '/missing')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('have what their handler throws answered by the next handler for it', async () => {
    const engine = new FakeEngine();
    await using started = app(engine);
    await started.start();

    const response = await engine.send('GET', '/admin/conflict');
    expect([response.status, response.body]).toEqual([503, 'app: db']);
  });

  it('don’t answer requests no route matched', async () => {
    const engine = new FakeEngine();
    await using started = new Application(engine)
      .group('/admin', (admin) =>
        admin.exception(HttpError, () => reply(404, 'admin 404')),
      )
      .exception(HttpError, () => reply(404, 'app 404'));
    await started.start();

    expect((await engine.send('GET', '/admin/nothing')).body).toBe('app 404');
  });

  it('refuse a second handler for one class in one group, not across groups', () => {
    const started = new Application(new FakeEngine()).exception(
      DbError,
      () => 'app',
    );
    started.group('/a', (a) => {
      a.exception(DbError, () => 'a');
      expect(() => a.exception(DbError, () => 'again')).toThrow(
        /already registered/,
      );
    });
  });
});

describe('An exception handler that rethrows', () => {
  it('passes the error to a less specific handler of the same level', async () => {
    class Missing extends Error {}
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .exception(Missing, (error) => {
        throw error;
      })
      .exception(Error, () => reply(500, 'catch-all'))
      .get('/', () => {
        throw new Missing();
      });
    await app.start();
    expect((await engine.send('GET', '/')).body).toBe('catch-all');
  });
});
