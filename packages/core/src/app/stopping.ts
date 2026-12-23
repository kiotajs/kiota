import { Token } from '../di/index.js';

/**
 * `app.stopping` in the application's container, for services and handler
 * classes that run long work: a signal that aborts as the app stops.
 */
export const Stopping: Token<AbortSignal> = new Token<AbortSignal>('Stopping');
