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
  /**
   * A logger that writes like this one, with `fields` on every line, such
   * as `{ requestId: 'abc' }`: what `call.addLogFields` uses (pino's has
   * the same name). Without it, `withLogFields` passes the fields as the
   * last data of each call.
   */
  child?(fields: LogFields): Logger;
}

/** Named values to put on every line of a logger, such as `{ requestId: 'abc' }`. */
export type LogFields = Readonly<Record<string, unknown>>;

/** The application's logger (`app.log`), in its container, for services to depend on. */
export const Log = new Token<Logger>('kiota.Log');

/**
 * The request's logger, `call.log`, in each request's scope, for scoped
 * services to depend on: the app's logger with the fields added by
 * `call.addLogFields`, such as a request id, on every line.
 */
export const RequestLog = new Token<Logger>('kiota.RequestLog');

/**
 * `log` with `fields` on every line: `log.child(fields)` when it has
 * `child`, otherwise a logger passing `fields` as the last data of each
 * call, after the message's own.
 */
export function withLogFields(log: Logger, fields: LogFields): Logger {
  return log.child !== undefined
    ? log.child(fields)
    : appendFields(log, fields);
}

/**
 * A logger passing `fields` as the last data of each call to `log`, read
 * when each line is written: one over a `RequestLogger` keeps writing the
 * fields added to it later.
 */
export function appendFields(log: Logger, fields: LogFields): Logger {
  const to =
    (level: LogLevel) =>
    (message: string, ...data: unknown[]): void => {
      log[level](message, ...data, fields);
    };
  return {
    trace: to('trace'),
    debug: to('debug'),
    info: to('info'),
    warn: to('warn'),
    error: to('error'),
    isLevelEnabled: (level) => levelEnabled(log, level),
    child: (more) => appendFields(log, { ...fields, ...more }),
  };
}

/**
 * A request's logger: the app's, with the fields added so far. One object
 * for the whole request, so the one in the request's scope (`RequestLog`)
 * writes the fields added after it was resolved too.
 */
export class RequestLogger implements Logger {
  readonly #base: Logger;
  #fields: LogFields = {};
  #current: Logger;

  constructor(base: Logger) {
    this.#base = base;
    this.#current = base;
  }

  /** Put `fields` on every line from now on, replacing any of the same name. */
  add(fields: LogFields): void {
    this.#fields = { ...this.#fields, ...fields };
    this.#current = withLogFields(this.#base, this.#fields);
  }

  trace(message: string, ...data: unknown[]): void {
    this.#current.trace(message, ...data);
  }
  debug(message: string, ...data: unknown[]): void {
    this.#current.debug(message, ...data);
  }
  info(message: string, ...data: unknown[]): void {
    this.#current.info(message, ...data);
  }
  warn(message: string, ...data: unknown[]): void {
    this.#current.warn(message, ...data);
  }
  error(message: string, ...data: unknown[]): void {
    this.#current.error(message, ...data);
  }
  isLevelEnabled(level: LogLevel): boolean {
    return levelEnabled(this.#current, level);
  }
  /**
   * A logger with `fields` too, that keeps writing the fields added to
   * this one later: it writes through this logger, adding `fields` as data.
   */
  child(fields: LogFields): Logger {
    return appendFields(this, fields);
  }
}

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
