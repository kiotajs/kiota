import { Token } from '../di/index.js';

/**
 * `app.stopSignal` in the application's container, for services and handler
 * classes that run long work: a signal that aborts as the app stops.
 */
export const StopSignal: Token<AbortSignal> = new Token<AbortSignal>(
  'StopSignal',
);
