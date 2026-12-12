import { Token } from '../di/index.js';

/**
 * Where the application and its engine write what they have to report,
 * such as the address they listen on and errors no one else can answer.
 * `console` is one; wrap another logging library in an object of these four
 * methods to use it.
 */
export interface Logger {
  debug(message: string, ...data: unknown[]): void;
  info(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

/** The application's logger (`app.log`), in its container, for services to depend on. */
export const Log = new Token<Logger>('kiota.Log');

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/**
 * `console`, or nothing when `NODE_ENV` is `test`, so test runs stay quiet.
 * Read when the application is created.
 */
export function defaultLogger(): Logger {
  return process.env.NODE_ENV === 'test' ? silent : console;
}
