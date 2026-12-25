import { Bench, type EngineCheck, type EngineHarness } from './harness.js';
import { lifecycleChecks } from './lifecycle.js';
import { requestChecks } from './requests.js';
import { responseChecks } from './responses.js';
import { routingChecks } from './routing.js';

export { EngineCheckError } from './assert.js';
export type {
  EngineCheck,
  EngineCheckRequest,
  EngineCheckResponse,
  EngineHarness,
} from './harness.js';

/**
 * The behaviours every `HttpEngine` must have, as checks to run with your
 * test runner: that it hands the application each request as it came (its
 * URL, headers, body and `call.signal`), sends the response the application
 * decided on, tells it how the response went, and stops as asked. Most
 * also show that nothing in the server under the engine gets in between,
 * such as a router or a body parser of its own. Each check starts an
 * application on a fresh engine and stops it.
 *
 * @example
 * describe('MyEngine', () => {
 *   for (const check of engineChecks({ create: () => new MyEngine() })) {
 *     it(check.name, check.run);
 *   }
 * });
 */
export function engineChecks<Req, Res>(
  harness: EngineHarness<Req, Res>,
): readonly EngineCheck[] {
  const bench = new Bench(harness);
  return [
    ...routingChecks(bench),
    ...requestChecks(bench),
    ...responseChecks(bench),
    ...lifecycleChecks(bench),
  ];
}
