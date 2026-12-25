/** Thrown by an `EngineCheck` whose behaviour the engine doesn't have. */
export class EngineCheckError extends Error {
  override readonly name = 'EngineCheckError';
}

export function ok(value: boolean, what: string): void {
  if (!value) throw new EngineCheckError(`${what}: check failed.`);
}

export function equal(actual: unknown, expected: unknown, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new EngineCheckError(
      `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
    );
  }
}

export function deepEqual(
  actual: unknown,
  expected: unknown,
  what: string,
): void {
  if (JSON.stringify(sorted(actual)) !== JSON.stringify(sorted(expected))) {
    throw new EngineCheckError(
      `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
    );
  }
}

/** `value` with object keys sorted, so key order doesn't matter. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, sorted(item)]),
  );
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait up to a second for `condition`: hooks may run just after the client has its response. */
export async function eventually(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i++) await delay(10);
}

/** Something to wait for: `opened` resolves once `open` is called. */
export function gate(): {
  readonly opened: Promise<void>;
  readonly open: () => void;
} {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}
