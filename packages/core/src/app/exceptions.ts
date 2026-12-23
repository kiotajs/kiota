import type { AbstractConstructor } from '../di/index.js';
import { ApplicationError } from './errors.js';
import { HttpError } from './http.js';
import { ResponseValidationError } from './responses.js';
import type { HttpEngine } from './engine.js';
import type { ExceptionHandler } from './types.js';

type Handler<Req, Res> = ExceptionHandler<never, HttpEngine<Req, Res>>;

/** The exception handlers of the app, or of one group, by error class. */
export class ExceptionHandlers<Req, Res> {
  readonly #handlers = new Map<unknown, Handler<Req, Res>>();

  /** Register `handler` for `type`; a second one for the same class throws. */
  add<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, HttpEngine<Req, Res>>,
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
   * answer names what didn't match. A handler in `used` has had its turn:
   * one that rethrows its error passes it to a less specific one.
   */
  find(
    error: unknown,
    used: ReadonlySet<Handler<Req, Res>>,
  ): Handler<Req, Res> | undefined {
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
      if (handler !== undefined && !used.has(handler)) return handler;
      if (prototype === last) break;
    }
    return undefined;
  }
}

/** The exception handler for `exception(type, status)`. */
export function answerWith(status: number): ExceptionHandler {
  if (!Number.isInteger(status) || status < 400 || status > 599) {
    throw new ApplicationError(
      `An exception can only be answered with an error status (400 to 599), not ${String(status)}.`,
    );
  }
  // A server error's message is about the server, not for the client.
  const shown = status < 500;
  return (error) => {
    throw new HttpError(
      status,
      shown && error instanceof Error ? error.message : undefined,
      { cause: error },
    );
  };
}
