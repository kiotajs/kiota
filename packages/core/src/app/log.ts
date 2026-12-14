import { Token } from '../di/index.js';

/** A logger method's name, from the most detailed level to the most severe. */
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

/** The levels, from the most detailed to the most severe. */
export const logLevels: readonly LogLevel[] = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
];

/**
 * Where the application and its engine write what they have to report,
 * such as the address they listen on and errors no one else can answer.
 * Wrap a logging library in an object of these methods to use it.
 *
 * kiota logs each request's route, error handling and response at
 * `trace`, and the steps of starting and stopping. It builds those messages
 * only when `isLevelEnabled('trace')` says the level is on, so implement it
 * (pino's has the same name) to keep tracing free when it is off; without
 * it, every level counts as on.
 */
export interface Logger {
  trace(message: string, ...data: unknown[]): void;
  debug(message: string, ...data: unknown[]): void;
  info(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
  /** Whether a message at `level` would be written. */
  isLevelEnabled?(level: LogLevel): boolean;
}

/** The application's logger (`app.log`), in its container, for services to depend on. */
export const Log = new Token<Logger>('kiota.Log');

/** Options for `consoleLogger`. */
export interface ConsoleLoggerOptions {
  /** The least severe level written; those below it are dropped. Defaults to `'debug'`. */
  readonly level?: LogLevel;
}

/**
 * A logger that writes to `console`, from `options.level` up (`'debug'`
 * by default, so `trace` is off). `trace` goes to `console.debug`, since
 * `console.trace` prints a stack trace. It is the app's logger when given
 * none; pass `consoleLogger({ level: 'trace' })` to see what kiota traces.
 */
export function consoleLogger(options: ConsoleLoggerOptions = {}): Logger {
  const level = options.level ?? 'debug';
  const from = logLevels.indexOf(level);
  if (from === -1) {
    throw new TypeError(
      `consoleLogger: level must be one of ${logLevels.join(', ')}, not ${level}.`,
    );
  }
  const enabled = (at: LogLevel): boolean => logLevels.indexOf(at) >= from;
  const to = (at: LogLevel, method: 'debug' | 'info' | 'warn' | 'error') =>
    enabled(at)
      ? (message: string, ...data: unknown[]): void => {
          // Looked up on each call, so a spy or patch on console still works.
          console[method](message, ...data);
        }
      : (): void => undefined;
  return {
    trace: to('trace', 'debug'),
    debug: to('debug', 'debug'),
    info: to('info', 'info'),
    warn: to('warn', 'warn'),
    error: to('error', 'error'),
    isLevelEnabled: enabled,
  };
}

/** Whether `log` writes `level`; a logger that can't say counts as writing it. */
export function levelEnabled(log: Logger, level: LogLevel): boolean {
  return log.isLevelEnabled?.(level) ?? true;
}
