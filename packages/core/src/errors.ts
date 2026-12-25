/** Thrown when an application is used in a state that doesn't allow it. */
export class ApplicationError extends Error {
  override readonly name = 'ApplicationError';
}
