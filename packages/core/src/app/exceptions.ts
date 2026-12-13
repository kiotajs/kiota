import type { AbstractConstructor } from '../di/index.js';
import { ApplicationError } from './errors.js';
import { HttpError } from './http.js';
import { ResponseValidationError } from './responses.js';
import type { ExceptionHandler } from './types.js';

/** The app's exception handlers, by error class. */
export class ExceptionHandlers<Req, Res> {
  readonly #handlers = new Map<unknown, ExceptionHandler<never, Req, Res>>();

  /** Register `handler` for `type`; a second one for the same class throws. */
  add<E>(
    type: AbstractConstructor<E>,
    handler: ExceptionHandler<E, Req, Res>,
  ): void {
    if (this.#handlers.has(type)) {
      throw new ApplicationError(
        `An exception handler for ${type.name} is already registered.`,
      );
    }
    this.#handlers.set(type, handler);
  }

  /**
   * The handler for the most specific class of `error` that has one. An
   * `HttpError` already says how to answer, so only a handler for
   * `HttpError` or one of its subclasses gets it, never one for a base
   * class such as `Error`: a catch-all for `Error` leaves 400s and 404s as
   * they are. The same goes for a `ResponseValidationError`, whose own
   * answer names what didn't match.
   */
  find(error: unknown): ExceptionHandler<never, Req, Res> | undefined {
    if (typeof error !== 'object' || error === null) return undefined;
    const last =
      error instanceof HttpError
        ? HttpError.prototype
        : error instanceof ResponseValidationError
          ? ResponseValidationError.prototype
          : null;
    for (
      let prototype: unknown = Object.getPrototypeOf(error);
      prototype !== null && typeof prototype === 'object';
      prototype = Object.getPrototypeOf(prototype)
    ) {
      const handler = this.#handlers.get(
        (prototype as { constructor?: unknown }).constructor,
      );
      if (handler !== undefined) return handler;
      if (prototype === last) break;
    }
    return undefined;
  }
}
