import { describe, it } from 'vitest';
import { NodeEngine } from '../../src/node/index.js';
import { engineChecks } from '@kiotajs/testing/engine';

describe('NodeEngine conformance', () => {
  for (const check of engineChecks({ create: () => new NodeEngine() })) {
    it(check.name, check.run);
  }
});
