import { describe, expect, it, vi } from 'vitest';
import {
  Application,
  ApplicationError,
  ConfigKey,
  DisposedError,
  LoggerKey,
  StopSignalKey,
} from '../../src/index.js';
import { testLogger } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';
import { key } from '../keys.js';

describe('Lifecycle hooks', () => {
  it('runs start hooks after the configuration is read and the container built', async () => {
    const Origins = new ConfigKey('Origins', {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => ({
          value: (value as { ORIGINS: string }).ORIGINS.split(','),
        }),
      },
    });
    const events: string[] = [];
    const engine = new FakeEngine();
    const app = new Application(engine, {
      config: { ORIGINS: 'a.example,b.example' },
    })
      .config(Origins)
      .onStart(async () => {
        await Promise.resolve();
        events.push(`start: ${app.container.get(Origins).join(' ')}`);
      })
      .onStart(() => events.push('start 2'))
      .get('/', () => 'home');
    app.container.factory(key('db'), () => events.push('db built'));

    await app.start();
    await app.stop();
    expect(events).toEqual([
      'db built',
      'start: a.example b.example',
      'start 2',
    ]);
    expect(() => app.onStart(() => undefined)).toThrow(
      'Cannot add a start hook: the application is stopped.',
    );
  });

  it('runs start hooks before listening and stopped hooks before disposal', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    app.container.factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => engine.events.push('db disposed'),
      }),
      { lifetime: 'singleton' },
    );
    app
      .onStart(() =>
        engine.events.push(`start 1, listening: ${String(engine.listening)}`),
      )
      .onStart(async () => {
        await Promise.resolve();
        engine.events.push('start 2');
      })
      .onStopped(() => engine.events.push('stop 1'))
      .onStopped(() =>
        engine.events.push(
          `stop 2, db: ${typeof app.container.get(key('db'))}`,
        ),
      );

    await app.start();
    await app.stop();
    expect(engine.events).toEqual([
      'start 1, listening: false',
      'start 2',
      'engine start',
      'engine stop',
      'stop 2, db: object',
      'stop 1',
      'db disposed',
    ]);
  });

  it('does not start when a start hook fails, and still runs the stopped hooks', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onStart(() => order.push('started job'))
      .onStart(() => {
        throw new Error('cache warm-up failed');
      })
      .onStopped(() => order.push('stopped job'));

    await expect(app.start()).rejects.toThrow('cache warm-up failed');
    // Never started, but it may hold what a start hook set up on it.
    expect(engine.events).toEqual(['engine stop']);
    expect(order).toEqual(['started job', 'stopped job']);
  });

  it('runs the stopped hooks when the engine fails to start', async () => {
    const engine = new FakeEngine();
    engine.failStart = new Error('port in use');
    const order: string[] = [];
    const app = new Application(engine)
      .onStart(() => order.push('start'))
      .onStopped(() => order.push('stop'));

    await expect(app.start()).rejects.toThrow('port in use');
    expect(order).toEqual(['start', 'stop']);
  });

  it('runs no stopped hooks when start failed before the start hooks', async () => {
    const engine = new FakeEngine();
    let stopped = false;
    const app = new Application(engine).onStopped(() => {
      stopped = true;
    });
    app.container.factory(
      key('broken'),
      () => {
        throw new Error('no config');
      },
      { lifetime: 'singleton' },
    );

    await expect(app.start()).rejects.toThrow();
    expect(stopped).toBe(false);
  });

  it('runs every stopped hook and disposes the container when one fails', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onStopped(() => order.push('first'))
      .onStopped(() => {
        throw new Error('job did not stop');
      });
    app.container.factory(
      key('db'),
      () => ({ [Symbol.dispose]: () => order.push('db disposed') }),
      { lifetime: 'singleton' },
    );
    await app.start();

    await expect(app.stop()).rejects.toThrow('job did not stop');
    expect(order).toEqual(['first', 'db disposed']);
  });

  it('rejects with every error when several stopped hooks fail', async () => {
    const [first, second] = [new Error('first'), new Error('second')];
    const app = new Application(new FakeEngine())
      .onStopped(() => {
        throw first;
      })
      .onStopped(() => {
        throw second;
      });
    await app.start();

    const error: unknown = await app.stop().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([second, first]);
  });

  it('runs ready hooks once listening, and stopping hooks before the engine stops', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine, { log: testLogger() })
      .onStart(() => engine.events.push('start'))
      .onReady((address) =>
        engine.events.push(
          `ready 1 on ${String(address.port)}, listening: ${String(engine.listening)}`,
        ),
      )
      .onReady(async () => {
        await Promise.resolve();
        engine.events.push('ready 2');
      })
      .onStopping(() =>
        engine.events.push(
          `stopping 1, listening: ${String(engine.listening)}`,
        ),
      )
      .onStopping(() => engine.events.push('stopping 2'))
      .onStopped(() => engine.events.push('stop'));

    await app.start({ port: 3000 });
    await app.stop();
    expect(engine.events).toEqual([
      'start',
      'engine start',
      'ready 1 on 3000, listening: true',
      'ready 2',
      'stopping 2',
      'stopping 1, listening: true',
      'engine stop',
      'stop',
    ]);
  });

  it('stops the app when a ready hook fails', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onReady(() => {
        throw new Error('registry unreachable');
      })
      .onStopping(() => order.push('stopping'))
      .onStopped(() => order.push('stop'));

    await expect(app.start()).rejects.toThrow('registry unreachable');
    expect(engine.events).toEqual(['engine start', 'engine stop']);
    expect(order).toEqual(['stopping', 'stop']);
  });

  it('runs no stopping hooks when the engine never listened', async () => {
    const engine = new FakeEngine();
    engine.failStart = new Error('port in use');
    let stopping = false;
    const app = new Application(engine).onStopping(() => {
      stopping = true;
    });

    await expect(app.start()).rejects.toThrow('port in use');
    await app.stop();
    expect(stopping).toBe(false);
  });

  it('stops the engine when a stopping hook fails, and rethrows its error', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onStopping(() => order.push('first'))
      .onStopping(() => {
        throw new Error('deregister failed');
      })
      .onStopped(() => order.push('stop'));
    await app.start();

    await expect(app.stop()).rejects.toThrow('deregister failed');
    expect(order).toEqual(['first', 'stop']);
    expect(engine.listening).toBe(false);
  });

  it('runs the stopping hooks once when stop is retried', async () => {
    const engine = new FakeEngine();
    let stopping = 0;
    const app = new Application(engine).onStopping(() => {
      stopping += 1;
    });
    await app.start();
    engine.failStop = new Error('close failed');

    await expect(app.stop()).rejects.toThrow('close failed');
    engine.failStop = undefined;
    await app.stop();
    expect(stopping).toBe(1);
  });

  it('rejects with the errors of the stopping hooks and the engine, and can be retried', async () => {
    const engine = new FakeEngine();
    const failure = new Error('deregister failed');
    const app = new Application(engine).onStopping(() => {
      throw failure;
    });
    await app.start();
    engine.failStop = new Error('close failed');

    const error: unknown = await app.stop().catch((e: unknown) => e);
    expect(error).toMatchObject({
      cause: engine.failStop,
      errors: [engine.failStop, failure],
    });
    engine.failStop = undefined;
    await app.stop();
    expect(engine.listening).toBe(false);
  });

  it('refuses hooks once started', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    await app.start();
    expect(() => app.onStart(() => undefined)).toThrow(
      'Cannot add a start hook: the application is started.',
    );
    expect(() => app.onStopped(() => undefined)).toThrow(ApplicationError);
    expect(() => app.onReady(() => undefined)).toThrow(
      'Cannot add a ready hook: the application is started.',
    );
    expect(() => app.onStopping(() => undefined)).toThrow(
      'Cannot add a stopping hook: the application is started.',
    );
  });
});

describe('Stop timeout', () => {
  it('passes the timeout to the engine, from stop or the app options', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine, { stopTimeout: 5_000 });
    await app.start();
    await app.stop();
    expect(engine.stopOptions).toEqual({ timeout: 5_000 });

    const other = new FakeEngine();
    const overridden = new Application(other, { stopTimeout: 5_000 });
    await overridden.start();
    await overridden.stop({ timeout: 10 });
    expect(other.stopOptions).toEqual({ timeout: 10 });

    const none = new FakeEngine();
    const byDefault = new Application(none);
    await byDefault.start();
    await byDefault.stop();
    expect(none.stopOptions).toEqual({ timeout: 10_000 });
  });

  it.each([Infinity, 2 ** 31])(
    'waits without a limit for %s, which no timer takes',
    async (stopTimeout) => {
      const engine = new FakeEngine();
      const app = new Application(engine, { stopTimeout });
      await app.start();
      await app.stop();
      expect(engine.stopOptions).toEqual({});
    },
  );

  it.each([-1, NaN, '10'])('refuses %s', async (timeout) => {
    const stopTimeout = timeout as number;
    expect(() => new Application(new FakeEngine(), { stopTimeout })).toThrow(
      ApplicationError,
    );
    const app = new Application(new FakeEngine());
    await app.start();
    await expect(app.stop({ timeout: stopTimeout })).rejects.toThrow(
      ApplicationError,
    );
    await app.stop();
  });

  it('bounds the cleanup after a failed start too', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine, { stopTimeout: 5_000 }).onReady(() => {
      throw new Error('registry unreachable');
    });
    await expect(app.start()).rejects.toThrow('registry unreachable');
    expect(engine.stopOptions).toEqual({ timeout: 5_000 });
  });
});

describe('A failed start', () => {
  it('logs an error while cleaning up, and rejects with its own', async () => {
    const log = testLogger();
    const failure = new Error('flush failed');
    const app = new Application(new FakeEngine(), { log })
      .onStart(() => {
        throw new Error('no database');
      })
      .onStopped(() => {
        throw failure;
      });
    await expect(app.start()).rejects.toThrow('no database');
    expect(log.entries).toEqual([
      {
        level: 'error',
        message: 'Stopping after a failed start failed',
        fields: { err: failure },
      },
    ]);
  });
});

describe('stop called by a hook', () => {
  it.each(['onStart', 'onReady'] as const)(
    'rejects in an %s hook, rather than wait for itself',
    async (name) => {
      const engine = new FakeEngine();
      const app: Application = new Application(engine);
      app[name](async () => {
        await Promise.resolve();
        await app.stop();
      });
      await expect(app.start()).rejects.toThrow(
        'A start or ready hook cannot stop the application',
      );
    },
  );

  it.each(['onStopping', 'onStopped'] as const)(
    'rejects in an %s hook, which it would wait for, and still stops',
    async (add) => {
      const engine = new FakeEngine();
      const app = new Application(engine);
      app[add](async () => {
        await Promise.resolve();
        await app.stop();
      });
      await app.start();
      await expect(app.stop()).rejects.toThrow(
        'A stopping or stopped hook cannot wait for the application to stop',
      );
      expect(engine.listening).toBe(false);
      expect(() => app.container.has(LoggerKey)).toThrow(DisposedError);
    },
  );

  it('does no harm in a stopped hook that does not wait for it', async () => {
    const app = new Application(new FakeEngine());
    app.onStopping(() => void app.stop()).onStopped(() => void app.stop());
    await app.start();
    await expect(app.stop()).resolves.toBeUndefined();
  });

  it('still waits for start when called from outside the hook', async () => {
    const engine = new FakeEngine();
    const hook = Promise.withResolvers<undefined>();
    const app = new Application(engine).onReady(() => hook.promise);
    const starting = app.start();
    await vi.waitFor(() => {
      expect(engine.listening).toBe(true);
    });
    const stopping = app.stop();
    expect(engine.listening).toBe(true);
    hook.resolve(undefined);
    await starting;
    await stopping;
    expect(engine.listening).toBe(false);
  });

  it('works later, from what a hook left behind', async () => {
    const engine = new FakeEngine();
    let later: Promise<void> | undefined;
    const app: Application = new Application(engine).onReady(() => {
      later = new Promise((resolve, reject) => {
        setTimeout(() => {
          app.stop().then(resolve, reject);
        }, 5);
      });
    });
    await app.start();
    await later;
    expect(engine.listening).toBe(false);
  });
});

describe('app.stopSignal', () => {
  it('aborts after the stopping hooks, before the engine stops', async () => {
    const seen: [string, boolean][] = [];
    const engine = new FakeEngine();
    const app = new Application(engine);
    const note = (at: string): void => {
      seen.push([at, app.stopSignal.aborted]);
    };
    const stop = engine.stop.bind(engine);
    engine.stop = (options) => {
      note('engine');
      return stop(options);
    };
    app.onStopping(() => {
      note('hook');
    });
    await app.start();
    expect(app.container.get(StopSignalKey)).toBe(app.stopSignal);
    await app.stop();
    expect(seen).toEqual([
      ['hook', false],
      ['engine', true],
    ]);
  });

  it('answers 503 for a request whose work it cut short', async () => {
    const engine = new FakeEngine();
    const log = testLogger();
    const entered = Promise.withResolvers<undefined>();
    const app = new Application(engine, { log });
    app.group('/api', (group) => {
      group.get('/wait', ({ scope }) => {
        const signal = scope.get(StopSignalKey);
        entered.resolve(undefined);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason as Error);
          });
        });
      });
      group.install((inner) => {
        expect(inner.stopSignal).toBe(app.stopSignal);
      });
    });
    await app.start();
    const waiting = engine.send('GET', '/api/wait');
    await entered.promise;
    await app.stop();
    expect((await waiting).status).toBe(503);
    expect(log.lines('error')).toEqual([]);
  });
});
