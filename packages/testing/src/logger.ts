import {
  consoleLogger,
  type LogFields,
  type LogLevel,
  type Logger,
} from '@kiotajs/core';

export type { LogLevel } from '@kiotajs/core';

/** One call to a `TestLogger`. */
export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  /** The fields given with the message, such as `{ err }` with the error that failed a request; `{}` for none. */
  readonly fields: LogFields;
}

/** Options for `testLogger`. */
export interface TestLoggerOptions {
  /**
   * The least severe level recorded; calls below it are dropped, and
   * `isLevelEnabled` says so. Defaults to `'debug'`, or to `print` when
   * that is lower; pass `'trace'` to record what kiota traces about each
   * request.
   */
  readonly level?: LogLevel;
  /**
   * Also write entries at this level and above to `console` as they come,
   * such as `'warn'` to see a failing request's error while a test runs.
   * Defaults to `false`: record only.
   */
  readonly print?: LogLevel | false;
}

/** A `Logger` that records what it is given, for a test to read. */
export interface TestLogger extends Logger {
  /** Every call recorded so far, in order. */
  readonly entries: readonly LogEntry[];
  /** The messages so far, as `level: message`, or only those of `level`. */
  lines(level?: LogLevel): string[];
  /** Forget what was recorded. */
  clear(): void;
  isLevelEnabled(level: LogLevel): boolean;
}

/** The levels, from the most detailed to the most severe. */
const levels: readonly LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error'];

function levelIndex(option: string, level: unknown): number {
  const index = levels.indexOf(level as LogLevel);
  if (index === -1) {
    throw new TypeError(
      `testLogger: ${option} must be one of ${levels.join(', ')}${option === 'print' ? ' or false' : ''}, not ${String(level)}.`,
    );
  }
  return index;
}

/**
 * A logger that records each call, to pass as `ApplicationOptions.log` and
 * check what the app logged: `lines()` gives `level: message` strings and
 * `entries` the fields too, such as the error a request failed with.
 *
 * @example
 * const log = testLogger();
 * const app = new Application(new TestEngine(), { log });
 * // ...
 * expect(log.lines('error')).toEqual([]);
 */
export function testLogger(options: TestLoggerOptions = {}): TestLogger {
  const entries: LogEntry[] = [];
  const print = options.print ?? false;
  const from = print === false ? levels.length : levelIndex('print', print);
  // Printing a level records it too, unless `level` says otherwise.
  const lowest =
    options.level === undefined
      ? Math.min(from, levels.indexOf('debug'))
      : levelIndex('level', options.level);
  if (from < lowest) {
    throw new TypeError(
      `testLogger: print (${String(print)}) is below level (${options.level ?? ''}), so it would print nothing at that level.`,
    );
  }
  const printer = print === false ? undefined : consoleLogger({ level: print });
  const isLevelEnabled = (level: LogLevel): boolean =>
    levels.indexOf(level) >= lowest;
  const record =
    (level: LogLevel) =>
    (
      ...line: [message: string] | [fields: LogFields, message: string]
    ): void => {
      if (!isLevelEnabled(level)) return;
      const [fields, message] = line.length === 1 ? [{}, line[0]] : line;
      entries.push({ level, message, fields });
      printer?.[level](fields, message);
    };
  return {
    entries,
    trace: record('trace'),
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    isLevelEnabled,
    lines: (level) =>
      entries
        .filter((entry) => level === undefined || entry.level === level)
        .map((entry) => `${entry.level}: ${entry.message}`),
    clear: () => {
      entries.length = 0;
    },
  };
}
