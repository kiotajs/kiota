import { Token } from '../di/index.js';

/**
 * Where the application and its engine write what they have to report,
 * such as the address they listen on and errors no one else can answer.
 * Wrap a logging library in an object of these five methods to use it,
 * from the most detailed level, `trace`, to the most severe, `error`.
 *
 * Wrappers should check a level is on before they format anything, since
 * `trace` calls may sit on paths that run for every request.
 */
export interface Logger {
  trace(message: string, ...data: unknown[]): void;
  debug(message: string, ...data: unknown[]): void;
  info(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

/** The application's logger (`app.log`), in its container, for services to depend on. */
export const Log = new Token<Logger>('kiota.Log');

/**
 * The logger an application uses when given none: it writes to `console`,
 * under tests too, so a request that fails with a `500` says why. `trace`
 * goes to `console.debug`, since `console.trace` prints a stack trace. Pass
 * `testLogger()` (@kiotajs/testing) to record instead.
 */
export function defaultLogger(): Logger {
  const to =
    (method: 'debug' | 'info' | 'warn' | 'error') =>
    (message: string, ...data: unknown[]): void => {
      console[method](message, ...data);
    };
  return {
    trace: to('debug'),
    debug: to('debug'),
    info: to('info'),
    warn: to('warn'),
    error: to('error'),
  };
}
