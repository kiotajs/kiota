import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Application,
  ApplicationError,
  ConfigError,
  ConfigKey,
  type ApplicationOptions,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

const Settings = new ConfigKey(
  'Settings',
  z.object({ PROXIES: z.string().transform((list) => list.split(',')) }),
);

function make(
  PROXIES: string | undefined,
  trustProxy: ApplicationOptions['trustProxy'] = (container) =>
    container.get(Settings).PROXIES,
) {
  const engine = new FakeEngine();
  const app = new Application(engine, { config: { PROXIES }, trustProxy })
    .config(Settings)
    .get('/', ({ client }) => client.address);
  const addressFrom = async (address: string): Promise<unknown> => {
    const headers = { 'x-forwarded-for': '203.0.113.7' };
    const connection = { address };
    return (await engine.get('/', { headers, connection })).body;
  };
  return { app, engine, addressFrom };
}

describe('trustProxy', () => {
  it('takes the proxies from the configuration', async () => {
    const made = make('loopback,10.0.0.0/8');
    const { addressFrom } = made;
    await using app = made.app;
    await app.start();
    expect(await addressFrom('10.0.0.1')).toBe('203.0.113.7');
    expect(await addressFrom('::1')).toBe('203.0.113.7');
    expect(await addressFrom('192.0.2.1')).toBe('192.0.2.1');
  });

  it('asks once, before the start hooks', async () => {
    const events: string[] = [];
    const made = make('loopback', () => {
      events.push('trustProxy');
      return ['loopback'];
    });
    const { engine, addressFrom } = made;
    await using app = made.app;
    expect(events).toEqual([]);
    await app.onStart(() => events.push('start hook')).start();
    await addressFrom('127.0.0.1');
    await addressFrom('127.0.0.1');
    expect(events).toEqual(['trustProxy', 'start hook']);
    expect(engine.listening).toBe(true);
  });

  it.each([
    ['an entry that is no address', 'loopback,2', undefined],
    ['nothing', 'loopback', () => undefined],
    ['true', 'loopback', () => true],
    ['a promise', 'loopback', () => Promise.resolve([])],
  ])('fails to start when given %s', async (_, proxies, trustProxy) => {
    const { app, engine } = make(proxies, trustProxy as never);
    await expect(app.start()).rejects.toThrow(ApplicationError);
    expect(engine.listening).toBe(false);
  });

  it('is not asked when the configuration is wrong', async () => {
    let asked = false;
    const { app } = make(undefined, () => {
      asked = true;
      return [];
    });
    await expect(app.start()).rejects.toThrow(ConfigError);
    expect(asked).toBe(false);
  });

  it('refuses a wrong list as the application is made', () => {
    expect(() => make('loopback', ['2'])).toThrow(ApplicationError);
  });
});
