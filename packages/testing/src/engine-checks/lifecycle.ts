import { Application } from '@kiotajs/core';
import { delay, equal, gate } from './assert.js';
import { check, type Bench, type EngineCheck } from './harness.js';

/** Stopping. */
export function lifecycleChecks<Req, Res>(
  bench: Bench<Req, Res>,
): readonly EngineCheck[] {
  return [
    check('stops after a start that failed before it listened', async () => {
      const app = new Application(bench.create(), { config: {} });
      const failure = new Error('A start hook failed.');
      app.onStart(() => {
        throw failure;
      });
      const outcome: unknown = await Promise.race([
        app
          .start({ host: '127.0.0.1', port: 0 })
          .catch((error: unknown) => error),
        new Promise((resolve) => setTimeout(resolve, 1000, 'still starting')),
      ]);
      equal(outcome, failure, 'what start rejected with');
    }),

    check('waits for requests in flight when stopping', async () => {
      const entered = gate();
      const finish = gate();
      const { app, request } = await bench.start((starting) =>
        starting.get('/slow', async () => {
          entered.open();
          await finish.opened;
          return 'done';
        }),
      );
      const pending = request({ method: 'GET', path: '/slow' });
      await entered.opened;
      let stopped = false;
      const stopping = app.stop().then(() => {
        stopped = true;
      });
      await delay(20);
      equal(stopped, false, 'stop resolved before the request finished');
      finish.open();
      const response = await pending;
      equal(response.status, 200, 'the request in flight still got its answer');
      await stopping;
      const after = await request({ method: 'GET', path: '/slow' }).then(
        () => 'answered',
        () => 'refused',
      );
      equal(after, 'refused', 'a request after stop');
    }),

    check('closes requests still running after the stop timeout', async () => {
      const entered = gate();
      const { app, request } = await bench.start((starting) =>
        starting.get('/hang', () => {
          entered.open();
          return new Promise(() => undefined);
        }),
      );
      // Settles once the engine ends the request: refused, cut or answered.
      const ended = request({ method: 'GET', path: '/hang' }).then(
        () => 'ended',
        () => 'ended',
      );
      await entered.opened;
      const stopped = await Promise.race([
        app.stop({ timeout: 50 }).then(() => 'stopped'),
        delay(2000).then(() => 'hung'),
      ]);
      equal(stopped, 'stopped', 'stop({ timeout: 50 })');
      const outcome = await Promise.race([
        ended,
        delay(1000).then(() => 'still open'),
      ]);
      equal(outcome, 'ended', 'the request still running after the timeout');
    }),
  ];
}
