import { RegistrationError } from './errors.js';
import { describeKey, isKey, type Key } from './token.js';
import type {
  ConflictPolicy,
  Disposer,
  Lifetime,
  RegistrationOptions,
} from './types.js';

/*
 * Runtime checks of the options callers pass, which the types can't enforce
 * on plain JavaScript callers or casts.
 */

const LIFETIMES: readonly Lifetime[] = ['singleton', 'transient', 'scoped'];

const CONFLICT_POLICIES: readonly ConflictPolicy[] = ['error', 'keep-first'];

/** The lifetime and dispose hook of a `factory` or `class` registration. */
export function checkFactoryOptions(
  key: Key,
  options: RegistrationOptions<never>,
): { lifetime: Lifetime; dispose: Disposer<never> | undefined } {
  const { lifetime = 'singleton' } = options;
  if (!LIFETIMES.includes(lifetime)) {
    throw new RegistrationError(
      `Unknown lifetime ${JSON.stringify(lifetime)} for ${describeKey(key)}. Use one of ${LIFETIMES.join(', ')}.`,
    );
  }
  const { dispose } = options;
  if (dispose !== undefined) {
    if (typeof dispose !== 'function') {
      throw new RegistrationError(
        `The dispose hook for ${describeKey(key)} must be a function.`,
      );
    }
    if (lifetime === 'transient') {
      throw new RegistrationError(
        `${describeKey(key)} is transient, so it cannot have a dispose hook: the container never keeps transients.`,
      );
    }
  }
  return { lifetime, dispose };
}

/** Refuses a key that is not a string, symbol, `Token` or class. */
export function checkKey(key: unknown, role = 'key'): void {
  if (!isKey(key)) {
    throw new RegistrationError(
      `Invalid ${role} ${describeKey(key as Key)}. Use a string, a symbol, a Token or a class.`,
    );
  }
}

/** Checks `ContainerOptions.onConflict` when the container is created. */
export function checkConflictPolicy(policy: ConflictPolicy): ConflictPolicy {
  if (!CONFLICT_POLICIES.includes(policy)) {
    throw new RegistrationError(
      `Unknown conflict policy ${JSON.stringify(policy)}. Use one of ${CONFLICT_POLICIES.join(', ')}.`,
    );
  }
  return policy;
}
