import { describe, expect, it } from 'vitest';
import {
  Container,
  DisposedError,
  ServiceNotCreatedError,
  type ContainerEvent,
} from '../../src/index.js';
import { Resource } from './fixtures.js';
import { key } from '../keys.js';

describe('Observe', () => {
  it('reports creation and disposal of every lifetime, with timings', async () => {
    const events: ContainerEvent[] = [];
    const container = new Container()
      .factory(key('db'), () => new Resource(), { lifetime: 'singleton' })
      .factory(key('session'), () => new Resource(), { lifetime: 'scoped' })
      .factory(key('job'), () => 1, { lifetime: 'transient' });
    const stop = container.observe((event) => events.push(event));
    container.get(key('db'));
    const scope = container.createScope();
    scope.get(key('session'));
    scope.get(key('job'));
    await container.dispose();
    stop();
    expect(
      events.map(
        (e) => `${e.status} ${e.phase} ${String(e.key)} ${e.lifetime}`,
      ),
    ).toEqual([
      'begin create Token(db) singleton',
      'end create Token(db) singleton',
      'begin create Token(session) scoped',
      'end create Token(session) scoped',
      'begin create Token(job) transient',
      'end create Token(job) transient',
      'begin dispose Token(session) scoped',
      'end dispose Token(session) scoped',
      'begin dispose Token(db) singleton',
      'end dispose Token(db) singleton',
    ]);
    for (const event of events) {
      if (event.status === 'end') {
        expect(event.duration).toBeGreaterThanOrEqual(0);
        expect(event).not.toHaveProperty('error');
      }
    }
  });

  it('ends an async creation when its promise settles, and reports failures', async () => {
    const events: ContainerEvent[] = [];
    const cause = new Error('offline');
    let release: () => void = () => undefined;
    const container = new Container()
      .factory(
        key('db'),
        () =>
          new Promise<number>((resolve) => {
            release = () => {
              resolve(1);
            };
          }),
        { lifetime: 'singleton' },
      )
      .factory(key('broken'), () => {
        throw cause;
      });
    container.observe((event) => events.push(event));
    const db = container.get(key('db'));
    expect(events.map((e) => e.status)).toEqual(['begin']);
    release();
    await expect(db).resolves.toBe(1);
    expect(events.map((e) => e.status)).toEqual(['begin', 'end']);
    expect(() => container.get(key('broken'))).toThrow(ServiceNotCreatedError);
    expect(events.at(-1)).toMatchObject({
      status: 'end',
      phase: 'create',
      key: key('broken'),
      error: cause,
    });
  });

  it('reports a failed disposal, ignores a throwing observer, and stops when asked', async () => {
    const events: ContainerEvent[] = [];
    const container = new Container().factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => {
          throw new Error('stuck');
        },
      }),
      { lifetime: 'singleton' },
    );
    container.observe(() => {
      throw new Error('observer');
    });
    const stop = container.observe((event) => events.push(event));
    container.get(key('db'));
    stop();
    await expect(container.dispose()).rejects.toThrow('stuck');
    expect(events).toHaveLength(2);

    const watched = new Container().factory(
      key('db'),
      () => ({
        [Symbol.dispose]: () => {
          throw new Error('stuck');
        },
      }),
      { lifetime: 'singleton' },
    );
    watched.get(key('db'));
    watched.observe((event) => events.push(event));
    await expect(watched.dispose()).rejects.toThrow('stuck');
    expect(events.at(-1)).toMatchObject({
      status: 'end',
      phase: 'dispose',
      error: new Error('stuck'),
    });
  });

  it('refuses observe after disposal', async () => {
    const container = new Container();
    await container.dispose();
    expect(() => container.observe(() => undefined)).toThrow(DisposedError);
  });
});
