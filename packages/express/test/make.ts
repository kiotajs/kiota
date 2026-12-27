import { Application } from '@kiotajs/core';
import { testLogger } from '@kiotajs/testing';
import { ExpressEngine, type ExpressEngineOptions } from '../src/index.js';

/** An app on Express that logs to `log`, not to the console. */
export function make(options?: ExpressEngineOptions) {
  const log = testLogger();
  const app = new Application(new ExpressEngine(options), { config: {}, log });
  return { app, log };
}
