import { describe, expect, it } from 'vitest';
import {
  Application,
  HttpError,
  reply,
  type LogLevel,
  type Logger,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';
import { key } from '../keys.js';

/** A logger keeping `level: message` lines, with trace on or off. */
function recordingLog(lines: string[], trace = true): Logger {
  const record =
    (level: LogLevel) =>
    (message: string): void => {
      lines.push(`${level}: ${message}`);
    };
  return {
    trace: record('trace'),
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    isLevelEnabled: (level) => trace || level !== 'trace',
  };
}

const traced = (lines: string[]): string[] =>
  lines
    .filter((line) => line.startsWith('trace: '))
    .map((line) => line.slice(7).replace(/[\d.]+ms$/, '…ms'));

describe('Tracing', () => {
  it('traces the route, the error handling and the response of each request', async () => {
    const lines: string[] = [];
    const engine = new FakeEngine();
    class Missing extends Error {}
    await using app = new Application(engine, { log: recordingLog(lines) })
      .exception(Missing, () => reply(404, 'no such user'))
      .get('/users/:id', ({ params }) => {
        if (params.id === '0') throw new Missing();
        if (params.id === 'x') throw new HttpError(400);
        return { id: params.id };
      });
    await app.start();
    lines.length = 0;

    await engine.send('GET', '/users/7');
    await engine.send('GET', '/users/0');
    await engine.send('GET', '/users/x');
    await engine.send('GET', '/nowhere');
    expect(traced(lines)).toEqual([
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

  it('traces an error no one answered, before the engine reports it', async () => {
    const lines: string[] = [];
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      log: recordingLog(lines),
    }).get('/boom', () => {
      throw new TypeError('boom');
    });
    await app.start();
    lines.length = 0;

    await engine.send('GET', '/boom').catch(() => undefined);
    expect(traced(lines)).toContain(
      'GET /boom: TypeError not answered; left to the engine',
    );
  });

  it('traces starting and stopping', async () => {
    const lines: string[] = [];
    const app = new Application(new FakeEngine(), { log: recordingLog(lines) })
      .onStart(() => undefined)
      .onStopped(() => undefined)
      .get('/', () => 'home');
    await app.start({ port: 3000 });
    await app.stop({ timeout: 50 });
    expect(traced(lines)).toEqual([
      'Read 0 configuration entries',
      'Built the container',
      'Route GET /',
      'Running 1 start hook',
      'Stopping the engine, waiting at most 50ms for requests in flight',
      'Running 1 stopped hook',
      'Disposing the container',
    ]);
  });

  it('builds nothing when trace is off', async () => {
    const lines: string[] = [];
    const engine = new FakeEngine();
    await using app = new Application(engine, {
      log: recordingLog(lines, false),
    }).post('/', () => 'ok');
    await app.start();
    engine.readRequests = 0;

    await engine.send('POST', '/');
    expect(traced(lines)).toEqual([]);
    // The request was never read just to name it in a trace line.
    expect(engine.readRequests).toBe(0);
  });

  it('names an error by the name it set, else by its class', async () => {
    const lines: string[] = [];
    const engine = new FakeEngine();
    class NotFound extends Error {}
    await using app = new Application(engine, { log: recordingLog(lines) })
      .exception(NotFound, 404)
      .exception(Error, 500)
      .get('/missing', () => {
        throw new NotFound();
      })
      .get('/aborted', () => {
        throw new DOMException('gone', 'AbortError');
      });
    await app.start();
    lines.length = 0;

    await engine.send('GET', '/missing');
    await engine.send('GET', '/aborted');
    expect(traced(lines)).toContain(
      'GET /missing: NotFound passed to its exception handler',
    );
    expect(traced(lines)).toContain(
      'GET /aborted: AbortError passed to its exception handler',
    );
  });

  it('carries on when the logger throws while tracing', async () => {
    const lines: string[] = [];
    const log: Logger = {
      ...recordingLog(lines),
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
