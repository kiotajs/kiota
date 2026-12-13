import { describe, expect, it } from 'vitest';
import {
  Application,
  ApplicationError,
  ConfigKey,
  type EngineRoute,
  type Logger,
} from '../../src/index.js';
import type { TestRequest, TestResponse } from '@kiotajs/testing';
import { FakeEngine } from './fake-engine.js';

function quietLog(): Logger {
  const ignore = (): void => undefined;
  return { debug: ignore, info: ignore, warn: ignore, error: ignore };
}

describe('Lifecycle hooks', () => {
  it('runs configured hooks after config and validation, before the routes go to the engine', async () => {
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
    const engine = new (class extends FakeEngine {
      override route(route: EngineRoute<TestRequest, TestResponse>): void {
        events.push(`route ${route.path}`);
        super.route(route);
      }
    })();
    const app = new Application(engine, {
      config: { ORIGINS: 'a.example,b.example' },
    })
      .config(Origins)
      .onConfigured(async () => {
        await Promise.resolve();
        events.push(`configured: ${app.container.get(Origins).join(' ')}`);
      })
      .onConfigured(() => events.push('configured 2'))
      .onStart(() => events.push('start'))
      .get('/', () => 'home');
    app.container.factory('db', () => events.push('db built'));

    await app.start();
    await app.stop();
    expect(events).toEqual([
      'db built',
      'configured: a.example b.example',
      'configured 2',
      'route /',
      'start',
    ]);
    expect(() => app.onConfigured(() => undefined)).toThrow(
      'Cannot add a configured hook: the application is stopped.',
    );
  });

  it('does not start when a configured hook fails', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine)
      .onConfigured(() => {
        throw new Error('bad origins');
      })
      .onStart(() => engine.events.push('start'));
    await expect(app.start()).rejects.toThrow('bad origins');
    expect(engine.events).toEqual([]);
  });

  it('runs start hooks before listening and stop hooks before disposal', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine);
    app.container.factory(
      'db',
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
      .onStop(() => engine.events.push('stop 1'))
      .onStop(() =>
        engine.events.push(`stop 2, db: ${typeof app.container.get('db')}`),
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

  it('does not start when a start hook fails, and still runs the stop hooks', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onStart(() => order.push('started job'))
      .onStart(() => {
        throw new Error('cache warm-up failed');
      })
      .onStop(() => order.push('stopped job'));

    await expect(app.start()).rejects.toThrow('cache warm-up failed');
    expect(engine.events).toEqual([]);
    expect(order).toEqual(['started job', 'stopped job']);
  });

  it('runs the stop hooks when the engine fails to start', async () => {
    const engine = new FakeEngine();
    engine.failStart = new Error('port in use');
    const order: string[] = [];
    const app = new Application(engine)
      .onStart(() => order.push('start'))
      .onStop(() => order.push('stop'));

    await expect(app.start()).rejects.toThrow('port in use');
    expect(order).toEqual(['start', 'stop']);
  });

  it('runs no stop hooks when start failed before the start hooks', async () => {
    const engine = new FakeEngine();
    let stopped = false;
    const app = new Application(engine).onStop(() => {
      stopped = true;
    });
    app.container.factory(
      'broken',
      () => {
        throw new Error('no config');
      },
      { lifetime: 'singleton' },
    );

    await expect(app.start()).rejects.toThrow();
    expect(stopped).toBe(false);
  });

  it('runs every stop hook and disposes the container when one fails', async () => {
    const engine = new FakeEngine();
    const order: string[] = [];
    const app = new Application(engine)
      .onStop(() => order.push('first'))
      .onStop(() => {
        throw new Error('job did not stop');
      });
    app.container.factory(
      'db',
      () => ({ [Symbol.dispose]: () => order.push('db disposed') }),
      { lifetime: 'singleton' },
    );
    await app.start();

    await expect(app.stop()).rejects.toThrow('job did not stop');
    expect(order).toEqual(['first', 'db disposed']);
  });

  it('runs ready hooks once listening, and stopping hooks before the engine stops', async () => {
    const engine = new FakeEngine();
    const app = new Application(engine, { log: quietLog() })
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
      .onStop(() => engine.events.push('stop'));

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
      .onStop(() => order.push('stop'));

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
      .onStop(() => order.push('stop'));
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

  it('refuses hooks once started', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine);
    await app.start();
    expect(() => app.onStart(() => undefined)).toThrow(
      'Cannot add a start hook: the application is started.',
    );
    expect(() => app.onStop(() => undefined)).toThrow(ApplicationError);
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
    const waiting = new Application(none);
    await waiting.start();
    await waiting.stop();
    expect(none.stopOptions).toEqual({});
  });
});
