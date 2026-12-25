import { describe, expect, it } from 'vitest';
import type { StopOptions } from '@kiotajs/core';
import {
  engineChecks,
  type EngineHarness,
} from '../src/engine-checks/index.js';
import { TestEngine } from '../src/index.js';

describe('TestEngine conformance', () => {
  for (const check of engineChecks({ create: () => new TestEngine() })) {
    it(check.name, check.run);
  }
});

describe('engineChecks', () => {
  it('fails for an engine that breaks the contract', async () => {
    // An engine that answers without asking the application.
    class Deaf extends TestEngine {
      override start(): ReturnType<TestEngine['start']> {
        return super.start(
          {
            match: () => undefined,
            handle: () => Promise.resolve(),
            handleUnmatched: () => Promise.resolve(),
            fail: () => Promise.resolve(),
          },
          {},
        );
      }
    }
    const harness: EngineHarness<unknown, unknown> = {
      create: () => new Deaf(),
    };
    const check = engineChecks(harness).find((c) =>
      c.name.startsWith('answers a request no route matches'),
    );
    await expect(check?.run()).rejects.toThrow(/expected 404/);
  });

  it('fails for an engine that stops waiting without ending hung requests', async () => {
    class Abandons extends TestEngine {
      override stop(options: StopOptions = {}): Promise<void> {
        void super.stop(); // Refuses new calls, never ends the hung one.
        return new Promise((resolve) => setTimeout(resolve, options.timeout));
      }
    }
    const check = engineChecks({ create: () => new Abandons() }).find((c) =>
      c.name.startsWith('closes requests'),
    );
    await expect(check?.run()).rejects.toThrow(/still running/);
  });
});
