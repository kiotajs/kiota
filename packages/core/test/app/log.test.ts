import { describe, expect, it } from 'vitest';
import {
  Application,
  HttpError,
  Log,
  reply,
  type Logger,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

function recordingLog(lines: string[]): Logger {
  const record =
    (level: string) =>
    (message: string): void => {
      lines.push(`${level}: ${message}`);
    };
  return {
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
  };
}

describe('Application log', () => {
  it('is in the container under Log, and given to the engine', async () => {
    const lines: string[] = [];
    const log = recordingLog(lines);
    const engine = new FakeEngine();
    await using app = new Application(engine, { log });

    expect(app.log).toBe(log);
    expect(app.container.get(Log)).toBe(log);
    await app.start({ port: 8080 });
    expect(engine.startOptions).toEqual({ port: 8080, log });
  });

  it('logs the address the app listens on', async () => {
    const lines: string[] = [];
    await using app = new Application(new FakeEngine(), {
      log: recordingLog(lines),
    });

    await app.start({ port: 3000 });
    expect(lines).toEqual(['info: Listening on http://[::]:3000']);
  });

  it('defaults to a quiet logger under NODE_ENV=test', () => {
    const app = new Application(new FakeEngine());
    expect(app.log).not.toBe(console);
  });

  it('refuses a container that already holds a Log', () => {
    const app = new Application(new FakeEngine());
    expect(
      () => new Application(new FakeEngine(), { container: app.container }),
    ).toThrow();
  });
});

describe('Server errors answered by an exception handler', () => {
  it('are still logged, unlike HttpErrors and client errors', async () => {
    const lines: string[] = [];
    const engine = new FakeEngine();
    class Missing extends Error {}
    await using app = new Application(engine, { log: recordingLog(lines) })
      .exception(Missing, 404)
      .exception(Error, 500)
      .get('/boom', () => {
        throw new Error('boom');
      })
      .get('/missing', () => {
        throw new Missing('no such thing');
      })
      .get('/busy', () => {
        throw new HttpError(503);
      });
    await app.start();
    lines.length = 0;

    expect((await engine.send('GET', '/boom')).status).toBe(500);
    expect((await engine.send('GET', '/missing')).status).toBe(404);
    expect((await engine.send('GET', '/busy')).status).toBe(503);
    expect(lines).toEqual(['error: A request failed:']);
  });

  it('pass the error itself to the log', async () => {
    const logged: unknown[] = [];
    const log = {
      ...recordingLog([]),
      error: (...args: unknown[]) => logged.push(args),
    };
    const engine = new FakeEngine();
    const error = new Error('boom');
    await using app = new Application(engine, { log })
      .exception(Error, () => reply(502, 'upstream failed'))
      .get('/boom', () => {
        throw error;
      });
    await app.start();

    expect((await engine.send('GET', '/boom')).status).toBe(502);
    expect(logged).toEqual([['A request failed:', error]]);
  });
});
