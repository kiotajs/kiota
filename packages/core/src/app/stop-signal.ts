import { Token } from '../di/index.js';

/**
 * The key of `app.stopSignal` in the application's container, for services and handler
 * classes that run long work: a signal that aborts as the app stops.
 */
export const StopSignalKey: Token<AbortSignal> = new Token<AbortSignal>(
  'kiota.StopSignal',
);
