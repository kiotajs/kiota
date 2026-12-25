import { engineChecks } from '@kiotajs/testing/engine';
import { describe, it } from 'vitest';
import { ExpressEngine } from '../src/index.js';

describe('ExpressEngine conformance', () => {
  for (const check of engineChecks({
    create: () => new ExpressEngine(),
  })) {
    it(check.name, check.run);
  }
});
