import { afterEach, describe, expect, it, vi } from 'vitest';
import { pino } from 'pino';
import {
  Application,
  HttpError,
  LoggerKey,
  consoleLogger,
  logMethods,
  reply,
  type Logger,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

function recordingLog(lines: string[]): Logger {
  const record =
    (level: string) =>
    (...line: unknown[]): void => {
      lines.push(`${level}: ${String(line.at(-1))}`);
    };
  return {
    trace: () => undefined,
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
  };
}

describe('Application log', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is in the container under LoggerKey', async () => {
    const lines: string[] = [];
    const log = recordingLog(lines);
    const engine = new FakeEngine();
    await using app = new Application(engine, { log });

    expect(app.log).toBe(log);
    expect(app.container.get(LoggerKey)).toBe(log);
    await app.start({ port: 8080 });
    expect(engine.startOptions).toEqual({ port: 8080 });
  });

  it('logs the address the app listens on', async () => {
    const lines: string[] = [];
    await using app = new Application(new FakeEngine(), {
      log: recordingLog(lines),
    });

    await app.start({ port: 3000 });
    expect(lines).toEqual(['info: Listening on http://[::]:3000']);
  });

  it('defaults to writing to console, under NODE_ENV=test too', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const app = new Application(new FakeEngine());
    app.log.info('hello');
    app.log.error({ id: 7 }, 'boom');
    expect(info.mock.calls).toEqual([['hello']]);
    expect(error.mock.calls).toEqual([['boom', { id: 7 }]]);
  });

  it('leaves trace off by default', () => {
    const debug = vi
      .spyOn(console, 'debug')
      .mockImplementation(() => undefined);
    const app = new Application(new FakeEngine());
    expect(app.log.isLevelEnabled?.('trace')).toBe(false);
    expect(app.log.isLevelEnabled?.('debug')).toBe(true);
    app.log.trace('resolving');
    app.log.debug('shown');
    expect(debug.mock.calls).toEqual([['shown']]);
  });

  it('refuses a container that already holds a logger', () => {
    const app = new Application(new FakeEngine());
    expect(
      () => new Application(new FakeEngine(), { container: app.container }),
    ).toThrow();
  });
});

describe('A pino logger', () => {
  it('is a Logger as it is, and writes errors with their stack', async () => {
    const lines: Record<string, unknown>[] = [];
    const log = pino(
      { level: 'info', base: null, timestamp: false },
      {
        write: (line: string) => {
          lines.push(JSON.parse(line) as Record<string, unknown>);
        },
      },
    );
    const engine = new FakeEngine();
    await using app = new Application(engine, { log })
      .intercept((call, next) => {
        call.addLogFields({ requestId: 'r1' });
        return next.handle(call);
      })
      .exception(Error, 500)
      .get('/', ({ log: requestLog }) => {
        requestLog.info({ step: 1 }, 'Working');
        throw new Error('boom');
      });
    await app.start();
    lines.length = 0;
    await engine.send('GET', '/');
    expect(lines).toEqual([
      { level: 30, requestId: 'r1', step: 1, msg: 'Working' },
      {
        level: 50,
        requestId: 'r1',
        err: {
          type: 'Error',
          message: 'boom',
          stack: expect.stringContaining('Error: boom') as unknown,
        },
        msg: 'A request failed',
      },
    ]);
  });
});

describe('consoleLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends trace to console.debug, never console.trace', () => {
    const debug = vi
      .spyOn(console, 'debug')
      .mockImplementation(() => undefined);
    const trace = vi
      .spyOn(console, 'trace')
      .mockImplementation(() => undefined);
    consoleLogger({ level: 'trace' }).trace({ key: 'Mailer' }, 'resolving');
    expect(debug).toHaveBeenCalledWith('resolving', { key: 'Mailer' });
    expect(trace).not.toHaveBeenCalled();
  });

  it('writes the message first, and an error last, by itself', () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const failure = new Error('refused');
    const log = consoleLogger();
    log.error({ err: failure }, 'Connecting failed');
    log.error({ err: failure, attempt: 2 }, 'Connecting failed');
    expect(error.mock.calls).toEqual([
      ['Connecting failed', failure],
      ['Connecting failed', { attempt: 2 }, failure],
    ]);
  });

  it('drops the levels below its own', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = consoleLogger({ level: 'warn' });
    log.info('quiet');
    log.warn('loud');
    expect(info).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('loud');
    expect(log.isLevelEnabled?.('info')).toBe(false);
  });

  it('refuses an unknown level', () => {
    expect(() => consoleLogger({ level: 'loud' as 'warn' })).toThrow(TypeError);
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
    expect(lines).toEqual(['error: A request failed']);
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
    expect(logged).toEqual([[{ err: error }, 'A request failed']]);
  });
});

describe('logMethods', () => {
  it('gives write each line’s level, fields and message', () => {
    const lines: unknown[] = [];
    const log: Logger = logMethods((...line) => lines.push(line));
    log.trace('a');
    log.debug({ n: 1 }, 'b');
    log.info('c');
    log.warn({}, 'd');
    log.error({ err: 'boom' }, 'e');
    expect(lines).toEqual([
      ['trace', {}, 'a'],
      ['debug', { n: 1 }, 'b'],
      ['info', {}, 'c'],
      ['warn', {}, 'd'],
      ['error', { err: 'boom' }, 'e'],
    ]);
  });
});
