import { describe, expect, it } from 'vitest';
import { Application, Log, type Logger } from '../../src/index.js';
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
