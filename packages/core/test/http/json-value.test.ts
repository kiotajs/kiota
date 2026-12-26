import { describe, expect, it } from 'vitest';
import { toJsonValue } from '../../src/http/json-value.js';

/** What a client reads of `value`. */
function sent(value: unknown): unknown {
  const text = JSON.stringify(value) as string | undefined;
  return text === undefined ? undefined : (JSON.parse(text) as unknown);
}

const shared = { a: 1 };

describe('toJsonValue', () => {
  it.each<[string, unknown]>([
    ['text', 'a'],
    ['a boolean', false],
    ['null', null],
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('a')],
    ['numbers', [1, -0, NaN, Infinity]],
    ['what an array leaves out', [undefined, () => 1, Symbol('a')]],
    // eslint-disable-next-line no-sparse-arrays -- What is tested.
    ['a hole', [1, , 2]],
    ['what an object leaves out', { a: undefined, b: () => 1, c: 1 }],
    ['a symbol key', { [Symbol('a')]: 1, b: 2 }],
    ['a date', { at: new Date(0), never: new Date(NaN) }],
    ['boxed values', [Object(1), Object('a'), Object(false)]],
    ['a map', new Map([[1, 2]])],
    ['an object used twice', { one: shared, two: [shared, shared] }],
    ['__proto__', JSON.parse('{"__proto__":{"a":1}}')],
    ['toJSON with its key', [{ toJSON: (key: unknown) => [key] }]],
    ['toJSON that gives another', { toJSON: () => ({ toJSON: () => 1 }) }],
    ['toJSON that gives nothing', { a: { toJSON: () => undefined } }],
  ])('gives what JSON.stringify sends for %s', (_what, value) => {
    expect(toJsonValue(value)).toStrictEqual(sent(value));
  });

  it('refuses a BigInt and a cycle', () => {
    const cycle: Record<string, unknown> = {};
    cycle.list = [cycle];
    expect(() => toJsonValue(cycle)).toThrow(TypeError);
    expect(() => toJsonValue([1n])).toThrow(TypeError);
    expect(() => toJsonValue(Object(1n))).toThrow(TypeError);
  });

  it('copies, so that a schema can change what it gets', () => {
    const inner = { a: 1 };
    const value = { inner, list: [inner] };
    const json = toJsonValue(value) as typeof value;
    expect(json).toStrictEqual(value);
    expect(json).not.toBe(value);
    expect(json.inner).not.toBe(inner);
    expect(json.list).not.toBe(value.list);
  });
});
