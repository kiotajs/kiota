import { expect, it } from 'vitest';
import { Application } from '@kiotajs/core';
import { testClient, testLogger } from '@kiotajs/testing';
import { ExpressEngine } from '../src/index.js';

it('never passes a request that failed on to later middleware', async () => {
  const log = testLogger();
  const app = new Application(new ExpressEngine(), { log });
  app
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- What is tested.
    .get('/broken', () => Promise.reject())
    .onReady(() => {
      app.engine.express.use((_request, response) => {
        response.send('fallback');
      });
    });
  await using client = await testClient(app);
  expect((await client.get('/broken')).status).toBe(500);
  expect(log.lines('error')).toEqual(['error: A request failed']);
  expect(await (await client.get('/other')).text()).toBe('fallback');
});
