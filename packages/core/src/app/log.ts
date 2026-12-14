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

/**
 * The logger an application uses when given none: `console`, under tests
 * too, so a request that fails with a `500` says why. Pass `testLogger()`
 * (@kiotajs/testing) to record instead.
 */
export function defaultLogger(): Logger {
  return console;
}
