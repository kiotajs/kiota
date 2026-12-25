import { engineChecks } from '@kiotajs/testing';
import { describe, it } from 'vitest';
import { FastifyEngine } from '../src/index.js';

describe('FastifyEngine conformance', () => {
  for (const check of engineChecks({
    create: () => new FastifyEngine(),
  })) {
    it(check.name, check.run);
  }
});
