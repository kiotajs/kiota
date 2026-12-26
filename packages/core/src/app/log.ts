import { Token } from '../di/index.js';

/** A logger method's name, from the most detailed level to the most severe. */
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

/** The levels, from the most detailed to the most severe. */
const logLevels: readonly LogLevel[] = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
];

/** Named values on a line of a log, such as `{ requestId: 'abc' }`. An error goes under `err`. */
export type LogFields = Readonly<Record<string, unknown>>;

/** Writes a line: a message, or fields and a message. */
export interface LogMethod {
  (message: string): void;
  (fields: LogFields, message: string): void;
}

/**
 * Where the application and its engine write what they have to report,
 * such as the address they listen on and errors no one else can answer.
 * A pino logger is one as it is; `logMethods` makes one of another library.
 *
 * Fields come before the message, as in pino, and an error is the field
 * `err`: `log.error({ err: error }, 'Sending the invoice failed')`.
 *
 * kiota logs each request's route, error handling and response at
 * `trace`, and the steps of starting and stopping. It builds those messages
 * only when `isLevelEnabled('trace')` says the level is on, so implement it
 * (pino's has the same name) to keep tracing free when it is off; without
 * it, every level counts as on.
 */
export interface Logger {
  readonly trace: LogMethod;
  readonly debug: LogMethod;
  readonly info: LogMethod;
  readonly warn: LogMethod;
  readonly error: LogMethod;
  /** Whether a message at `level` would be written. */
  isLevelEnabled?(level: LogLevel): boolean;
  /**
   * A logger that writes like this one, with `fields` on every line: what
   * `call.addLogFields` uses (pino's has the same name). Without it,
   * `withLogFields` adds the fields to those of each line.
   */
  child?(fields: LogFields): Logger;
}

/** The key of the application's logger (`app.log`) in its container, for services to depend on. */
export const LoggerKey: Token<Logger> = new Token<Logger>('kiota.Logger');

/**
 * The key of the request's logger, `call.log`, in each request's scope, for
 * scoped services to depend on: the app's logger with the fields added by
 * `call.addLogFields`, such as a request id, on every line.
 */
export const RequestLoggerKey: Token<Logger> = new Token<Logger>(
  'kiota.RequestLogger',
);

/** What a `LogMethod` is called with. */
type Line = [message: string] | [fields: LogFields, message: string];

/**
 * The methods of a `Logger`, each giving `write` its level and the line's
 * fields and message, with `{}` for a line without fields: to make a
 * logger of another library, or one around another logger.
 *
 * @example
 * const log: Logger = logMethods((level, fields, message) => {
 *   winston.log(level, message, fields);
 * });
 */
export function logMethods(
  write: (level: LogLevel, fields: LogFields, message: string) => void,
): Pick<Logger, LogLevel> {
  const method =
    (level: LogLevel): LogMethod =>
    (...line: Line) => {
      if (line.length === 1) write(level, {}, line[0]);
      else write(level, line[0], line[1]);
    };
  return {
    trace: method('trace'),
    debug: method('debug'),
    info: method('info'),
    warn: method('warn'),
    error: method('error'),
  };
}

/**
 * `log` with `fields` on every line: `log.child(fields)` when it has
 * `child`, otherwise a logger that adds them to those of each line.
 */
export function withLogFields(log: Logger, fields: LogFields): Logger {
  return log.child !== undefined ? log.child(fields) : addFields(log, fields);
}

/**
 * A logger adding `fields` to each line it gives `log`, under the line's
 * own: one over a `RequestLogger` keeps writing the fields added to it later.
 */
function addFields(log: Logger, fields: LogFields): Logger {
  return {
    ...logMethods((level, own, message) => {
      log[level]({ ...fields, ...own }, message);
    }),
    isLevelEnabled: (level) => levelEnabled(log, level),
    child: (more) => addFields(log, { ...fields, ...more }),
  };
}

/**
 * A request's logger: the app's, with the fields added so far. One object
 * for the whole request, so the one in the request's scope
 * (`RequestLoggerKey`) writes the fields added after it was resolved too.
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

  trace(...line: Line): void {
    write(this.#current, 'trace', line);
  }
  debug(...line: Line): void {
    write(this.#current, 'debug', line);
  }
  info(...line: Line): void {
    write(this.#current, 'info', line);
  }
  warn(...line: Line): void {
    write(this.#current, 'warn', line);
  }
  error(...line: Line): void {
    write(this.#current, 'error', line);
  }
  isLevelEnabled(level: LogLevel): boolean {
    return levelEnabled(this.#current, level);
  }
  /**
   * A logger with `fields` too, that keeps writing the fields added to
   * this one later: it writes through this logger.
   */
  child(fields: LogFields): Logger {
    return addFields(this, fields);
  }
}

/** Write `line`, as it was given, to `log`. */
function write(log: Logger, level: LogLevel, line: Line): void {
  if (line.length === 1) log[level](line[0]);
  else log[level](line[0], line[1]);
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
  return {
    ...logMethods((at, fields, message) => {
      if (enabled(at)) writeToConsole(at, fields, message);
    }),
    isLevelEnabled: enabled,
  };
}

/** Write a line to `console`: the message, the fields if there are any, and the error last, with its stack. */
function writeToConsole(
  level: LogLevel,
  { err, ...fields }: LogFields,
  message: string,
): void {
  const data: unknown[] = Object.keys(fields).length === 0 ? [] : [fields];
  if (err !== undefined) data.push(err);
  // `console.trace` prints a stack trace. Looked up on each call, so a spy
  // or patch on console still works.
  console[level === 'trace' ? 'debug' : level](message, ...data);
}

/** Whether `log` writes `level`; a logger that can't say counts as writing it. */
export function levelEnabled(log: Logger, level: LogLevel): boolean {
  return log.isLevelEnabled?.(level) ?? true;
}

/**
 * Write `message()` to `log` at trace, building it only when trace is on.
 * Best effort: a logger that throws never fails what it reports on.
 */
export function trace(log: Logger, message: () => string): void {
  try {
    if (levelEnabled(log, 'trace')) log.trace(message());
  } catch {
    // Tracing is not worth failing for.
  }
}
