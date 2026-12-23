import { Token } from '../src/index.js';

const tokens = new Map<string, Token<unknown>>();

/** The token for `name`, the same one each time, for tests that need many keys and no types. */
export function key<T>(name: string): Token<T> {
  const token = tokens.get(name) ?? new Token<unknown>(name);
  tokens.set(name, token);
  return token as Token<T>;
}
