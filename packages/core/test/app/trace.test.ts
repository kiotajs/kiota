import { describe, expect, it } from 'vitest';
import { Application, HttpError, reply, type Logger } from '../../src/index.js';
import { testLogger, type TestLogger } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';
import { key } from '../keys.js';

/** What `log` was traced, without the times. */
const traced = (log: TestLogger): string[] =>
  log
    .lines('trace')
    .map((line) => line.slice('trace: '.length).replace(/[\d.]+ms$/, '…ms'));

describe('Tracing', () => {
  it('traces the route, the error handling and the response of each request', async () => {
    const log = testLogger({ level: 'trace' });
    const engine = new FakeEngine();
    class Missing extends Error {}
    await using app = new Application(engine, { log })
      .exception(Missing, () => reply(404, 'no such user'))
      .get('/users/:id', ({ params }) => {
        if (params.id === '0') throw new Missing();
        if (params.id === 'x') throw new HttpError(400);
        return { id: params.id };
      });
    await app.start();
    log.clear();

    await engine.send('GET', '/users/7');
    await engine.send('GET', '/users/0');
    await engine.send('GET', '/users/x');
    await engine.send('GET', '/nowhere');
    expect(traced(log)).toEqual([
      'GET /users/7: matched route GET /users/:id',
      'GET /users/7: responded 200 in …ms',
      'GET /users/0: matched route GET /users/:id',
      'GET /users/0: Missing passed to its exception handler',
      'GET /users/0: responded 404 in …ms',
      'GET /users/x: matched route GET /users/:id',
      'GET /users/x: HttpError 400 answered with its own response',
      'GET /users/x: responded 400 in …ms',
      'GET /nowhere: matched no route',
      'GET /nowhere: HttpError 404 answered with its own response',
      'GET /nowhere: responded 404 in …ms',
    ]);
  });

  it('traces an error no one answered, before it is logged', async () => {
    const log = testLogger({ level: 'trace' });
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      log,
    }).get('/boom', () => {
      throw new TypeError('boom');
    });
    await app.start();
    log.clear();

    await engine.send('GET', '/boom').catch(() => undefined);
    expect(traced(log)).toContain('GET /boom: TypeError not answered');
  });

  it('traces starting and stopping', async () => {
    const log = testLogger({ level: 'trace' });
    const app = new Application(new FakeEngine(), { log })
      .onStart(() => undefined)
      .onStopped(() => undefined)
      .onStopped(() => undefined)
      .get('/', () => 'home');
    await app.start({ port: 3000 });
    await app.stop({ timeout: 50 });
    expect(traced(log)).toEqual([
      'Read 0 configuration entries',
      'Built the container',
      'Route GET /',
      'Running 1 start hook',
      'Stopping the engine, waiting at most 50ms for requests in flight',
      'Running 2 stopped hooks',
      'Disposing the container',
    ]);
  });

  it('builds nothing when trace is off', async () => {
    const written: string[] = [];
    const log: Logger = {
      ...testLogger(),
      trace: (...line: unknown[]) => written.push(String(line.at(-1))),
    };
    const engine = new FakeEngine();
    await using app = new Application(engine, { log }).post('/', () => 'ok');
    await app.start();

    await engine.send('POST', '/');
    expect(written).toEqual([]);
  });

  it('writes to a logger that does not say which levels it writes', async () => {
    const log = testLogger({ level: 'trace' });
    const { trace, debug, info, warn, error } = log;
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      log: { trace, debug, info, warn, error },
    }).get('/', () => 'ok');
    await app.start();

    await engine.send('GET', '/');
    expect(traced(log)).toContain('GET /: matched route GET /');
  });

  it('names an error by the name it set, else by its class', async () => {
    const log = testLogger({ level: 'trace' });
    const engine = new FakeEngine();
    class NotFound extends Error {}
    await using app = new Application(engine, { log })
      .exception(NotFound, 404)
      .exception(Error, 500)
      .get('/missing', () => {
        throw new NotFound();
      })
      .get('/aborted', () => {
        throw new DOMException('gone', 'AbortError');
      });
    await app.start();
    log.clear();

    await engine.send('GET', '/missing');
    await engine.send('GET', '/aborted');
    expect(traced(log)).toContain(
      'GET /missing: NotFound passed to its exception handler',
    );
    expect(traced(log)).toContain(
      'GET /aborted: AbortError passed to its exception handler',
    );
  });

  it('carries on when the logger throws while tracing', async () => {
    const log: Logger = {
      ...testLogger({ level: 'trace' }),
      trace: () => {
        throw new Error('transport closed');
      },
    };
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine, { log }).get('/', () => 'home');
    app.container.factory(
      key('db'),
      () => ({ [Symbol.dispose]: () => order.push('db disposed') }),
      { lifetime: 'singleton' },
    );
    await app.start();
    app.container.get(key('db'));
    expect((await engine.send('GET', '/')).status).toBe(200);
    await app.stop();
    expect(order).toEqual(['db disposed']);
  });
});
