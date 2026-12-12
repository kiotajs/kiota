import { describe, expect, it } from 'vitest';
import type { StopOptions } from '@kiotajs/core';
import { engineChecks, TestEngine, type EngineHarness } from '../src/index.js';

describe('TestEngine conformance', () => {
  for (const check of engineChecks({ create: () => new TestEngine() })) {
    it(check.name, check.run);
  }
});

describe('engineChecks', () => {
  it('fails for an engine that breaks the contract', async () => {
    // An engine whose fallback never answers: unmatched requests hang open.
    class NoFallback extends TestEngine {
      override fallback(): void {
        // Ignores the application's fallback.
      }
    }
    const harness: EngineHarness<unknown, unknown> = {
      create: () => new NoFallback(),
    };
    const check = engineChecks(harness).find((c) =>
      c.name.startsWith('runs the fallback'),
    );
    await expect(check?.run()).rejects.toThrow();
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
