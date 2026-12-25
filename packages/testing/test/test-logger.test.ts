import { afterEach, describe, expect, it, vi } from 'vitest';
import { Application, HttpError } from '@kiotajs/core';
import { TestEngine, testLogger } from '../src/index.js';

describe('testLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records each call, with its fields', () => {
    const log = testLogger();
    const error = new Error('boom');
    log.info('Listening');
    log.error({ err: error }, 'A request failed');
    expect(log.entries).toEqual([
      { level: 'info', message: 'Listening', fields: {} },
      { level: 'error', message: 'A request failed', fields: { err: error } },
    ]);
    expect(log.lines()).toEqual(['info: Listening', 'error: A request failed']);
    expect(log.lines('error')).toEqual(['error: A request failed']);
    log.clear();
    expect(log.entries).toEqual([]);
  });

  it('records what an app logs', async () => {
    const log = testLogger();
    const engine = new TestEngine();
    const app = new Application(engine, { log })
      .exception(Error, 500)
      .get('/fail', () => {
        throw new Error('boom');
      })
      .get('/missing', () => {
        throw new HttpError(404);
      });
    try {
      await app.start({ port: 3000 });
      await engine.get('/fail');
      await engine.get('/missing');
    } finally {
      await app.stop();
    }
    expect(log.lines()).toEqual([
      'info: Listening on http://127.0.0.1:3000',
      'error: A request failed',
    ]);
    expect(log.entries[1]?.fields).toEqual({ err: new Error('boom') });
  });

  it('prints from the given level up, as well as recording', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const log = testLogger({ print: 'warn' });
    log.info('quiet');
    log.warn({ size: 1 }, 'loud');
    expect(info).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('loud', { size: 1 });
    expect(log.lines()).toEqual(['info: quiet', 'warn: loud']);
  });

  it('records trace, and prints it with console.debug, never console.trace', () => {
    const debug = vi
      .spyOn(console, 'debug')
      .mockImplementation(() => undefined);
    const trace = vi
      .spyOn(console, 'trace')
      .mockImplementation(() => undefined);
    const log = testLogger({ print: 'trace' });
    log.trace({ route: '/' }, 'matched');
    expect(log.lines('trace')).toEqual(['trace: matched']);
    expect(debug).toHaveBeenCalledWith('matched', { route: '/' });
    expect(trace).not.toHaveBeenCalled();
  });

  it('drops trace unless its level is trace, and says so', async () => {
    const quiet = testLogger();
    quiet.trace('dropped');
    expect(quiet.entries).toEqual([]);
    expect(quiet.isLevelEnabled('trace')).toBe(false);

    const log = testLogger({ level: 'trace' });
    const engine = new TestEngine();
    const app = new Application(engine, { log }).get('/', () => 'home');
    try {
      await app.start();
      log.clear();
      await engine.get('/');
    } finally {
      await app.stop();
    }
    expect(log.lines('trace').slice(0, 2)).toEqual([
      'trace: GET /: matched route GET /',
      expect.stringMatching(/^trace: GET \/: responded 200 in [\d.]+ms$/),
    ]);
  });

  it('refuses to print below the level it records', () => {
    expect(() => testLogger({ level: 'info', print: 'debug' })).toThrow(
      TypeError,
    );
  });

  it('refuses an unknown level', () => {
    expect(() => testLogger({ level: 'loud' as 'warn' })).toThrow(TypeError);
  });

  it('refuses an unknown print level', () => {
    expect(() => testLogger({ print: 'loud' as 'warn' })).toThrow(TypeError);
  });
});
