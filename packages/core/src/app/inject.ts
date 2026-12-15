import type { Key, Token } from '../di/index.js';
import { isKey } from '../di/token.js';
import { ApplicationError } from './errors.js';
import type { Call } from './types.js';

/** The services `keys` name, in order: what `inject` resolves for them. */
export type Injected<K extends readonly Key[]> = {
  -readonly [I in keyof K]: K[I] extends Token<infer T>
    ? T
    : K[I] extends abstract new (...args: never[]) => infer T
      ? T
      : unknown;
};

/** The keys `inject` put on the functions it made. */
const KEYS = new WeakMap<object, readonly Key[]>();

/**
 * Give a function handler or interceptor its services as arguments, named
 * up front so `start` can check them: `start` fails if one isn't
 * registered (or declared with `app.declareScopeValue`), as it does for
 * `service(key)`. Each request resolves them from its scope, in the order
 * of `keys`, and passes them before the handler's own arguments (the call,
 * and for an interceptor `next`), so any lifetime works.
 *
 * ```ts
 * app.get('/products', inject([ProductService], (products, call) =>
 *   products.list(call.query.get('q') ?? ''),
 * ));
 * ```
 *
 * A token or a class gives its service type; a string or symbol key gives
 * `unknown`, so name it with a `Token` to type it.
 *
 * Passed to a route or `intercept`, the function gets its call's (and
 * `next`'s) types from there. Kept in a variable, it has nowhere to get
 * them: type the variable, `const auth: InterceptorFunction = inject(...)`.
 */
export function inject<
  const K extends readonly Key[],
  A extends readonly unknown[],
  R,
>(keys: K, fn: (...args: [...Injected<K>, ...A]) => R): (...args: A) => R {
  // Unknown: plain JavaScript can pass anything.
  const given: unknown = keys;
  if (!Array.isArray(given) || !given.every(isKey)) {
    throw new ApplicationError(
      'inject needs an array of keys (classes, tokens, strings or symbols).',
    );
  }
  if (typeof fn !== 'function') {
    throw new ApplicationError('inject needs a function to call.');
  }
  const named: readonly Key[] = Object.freeze([...keys]);
  const injected = (...args: A): R => {
    // The call is always the first argument, for handlers and interceptors.
    const { scope } = args[0] as Call;
    const services = named.map((key) => scope.get(key)) as Injected<K>;
    return fn(...services, ...args);
  };
  KEYS.set(injected, named);
  return injected;
}

/** The keys `value` was made with by `inject`, or none. */
export function injectedKeys(value: unknown): readonly Key[] {
  return (typeof value === 'function' && KEYS.get(value)) || [];
}
