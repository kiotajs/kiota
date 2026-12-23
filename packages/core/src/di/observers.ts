import { isPromiseLike } from './guards.js';
import type { FactoryProvider } from './registration.js';
import type { ContainerEvent, ContainerObserver } from './types.js';

/** The observers of a container and its scopes, and the timing of the work they watch. */
export class Observers {
  readonly #observers = new Set<ContainerObserver>();

  /** Adds `observer`; returns a function that removes it. */
  add(observer: ContainerObserver): () => void {
    this.#observers.add(observer);
    return () => {
      this.#observers.delete(observer);
    };
  }

  /**
   * Runs `work` for `provider`, telling the observers when it begins and
   * when it (or the promise it returns) ends. Returns what `work` returned,
   * the same promise included.
   */
  watch<T>(
    phase: 'create' | 'dispose',
    provider: FactoryProvider,
    work: () => T,
  ): T {
    if (this.#observers.size === 0) return work();
    const { key, lifetime } = provider;
    this.#notify({ status: 'begin', phase, key, lifetime });
    const begin = performance.now();
    const end = (failed: boolean, error?: unknown): void => {
      const duration = performance.now() - begin;
      this.#notify(
        failed
          ? { status: 'end', phase, key, lifetime, duration, error }
          : { status: 'end', phase, key, lifetime, duration },
      );
    };
    let result: T;
    try {
      result = work();
    } catch (error) {
      end(true, error);
      throw error;
    }
    if (!isPromiseLike(result)) {
      end(false);
      return result;
    }
    // A side branch, so the caller keeps the promise the work returned.
    Promise.resolve(result).then(
      () => {
        end(false);
      },
      (error: unknown) => {
        end(true, error);
      },
    );
    return result;
  }

  #notify(event: ContainerEvent): void {
    for (const observer of this.#observers) {
      try {
        observer(event);
      } catch {
        // An observer only watches; it can't stop the container's work.
      }
    }
  }
}
