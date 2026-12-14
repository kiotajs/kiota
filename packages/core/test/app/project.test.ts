import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { projector, toJsonValue } from '../../src/app/project.js';

const json = (schema: z.ZodType) =>
  schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' });

describe('toJsonValue', () => {
  it('gives what JSON.stringify sends', () => {
    class Money {
      constructor(readonly cents: number) {}
      toJSON(key: string) {
        return { cents: this.cents, key };
      }
    }
    const values: unknown[] = [
      { a: 1, b: undefined, c: () => 1, d: Symbol('s'), e: null },
      [1, undefined, () => 1, Symbol('s'), NaN, Infinity],
      { at: new Date(0), price: new Money(5), list: [new Money(1)] },
      [new Number(3), new String('s'), new Boolean(false)],
      'text',
      12,
      { nested: { deep: [{ x: -0 }] } },
      Object.assign(Object.create({ inherited: 1 }), { own: 2 }),
      new Map([[1, 2]]),
    ];
    for (const value of values) {
      expect(toJsonValue(value)).toEqual(JSON.parse(JSON.stringify(value)));
    }
    expect(toJsonValue(undefined)).toBeUndefined();
    expect(toJsonValue(() => 1)).toBeUndefined();
  });

  it('keeps a "__proto__" key as a field', () => {
    const parsed = JSON.parse('{"__proto__": {"x": 1}, "a": 2}') as unknown;
    expect(JSON.stringify(toJsonValue(parsed))).toBe(JSON.stringify(parsed));
    const record = projector(
      json(z.record(z.string(), z.object({ x: z.number().optional() }))),
    );
    expect(JSON.stringify(record(parsed))).toBe('{"__proto__":{"x":1},"a":2}');
    expect(Object.getPrototypeOf(record(parsed))).toBe(Object.prototype);
  });

  it('reads JSON.rawJSON values as the value they hold', () => {
    const { rawJSON } = JSON as { rawJSON?: (text: string) => unknown };
    if (rawJSON === undefined) return;
    expect(toJsonValue({ n: rawJSON('123') })).toEqual({ n: 123 });
  });

  it('throws on a BigInt or a cycle, as JSON.stringify does', () => {
    expect(() => toJsonValue({ n: 1n })).toThrow(TypeError);
    expect(() => toJsonValue({ n: Object(1n) as unknown })).toThrow(TypeError);
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => toJsonValue(cycle)).toThrow(TypeError);
    const shared = { x: 1 };
    expect(toJsonValue([shared, shared])).toEqual([{ x: 1 }, { x: 1 }]);
  });
});

describe('projector', () => {
  it('keeps the fields an object lists, at any depth', () => {
    const project = projector(
      json(
        z.object({
          id: z.string(),
          at: z.iso.datetime(),
          lines: z.array(z.object({ sku: z.string() })),
          owner: z.object({ name: z.string() }).nullable(),
          note: z.string().optional(),
        }),
      ),
    );
    const at = new Date(0);
    expect(
      project({
        id: 'o1',
        at,
        secret: 'x',
        lines: [{ sku: 'a', cost: 3 }],
        owner: { name: 'Ada', hash: 'h' },
      }),
    ).toEqual({
      id: 'o1',
      at,
      lines: [{ sku: 'a' }],
      owner: { name: 'Ada' },
    });
    expect(project({ id: 'o2', lines: [], owner: null })).toEqual({
      id: 'o2',
      lines: [],
      owner: null,
    });
  });

  it('keeps every field of loose objects and records', () => {
    const project = projector(
      json(
        z.object({
          loose: z.looseObject({ a: z.number() }),
          byId: z.record(z.string(), z.object({ x: z.number() })),
        }),
      ),
    );
    expect(
      project({
        loose: { a: 1, b: 2 },
        byId: { k: { x: 1, y: 2 } },
        gone: true,
      }),
    ).toEqual({ loose: { a: 1, b: 2 }, byId: { k: { x: 1 } } });
  });

  it('keeps the fields any branch of a union lists', () => {
    const project = projector(
      json(
        z.union([
          z.object({ kind: z.literal('a'), a: z.string() }),
          z.object({ kind: z.literal('b'), b: z.number() }),
        ]),
      ),
    );
    expect(project({ kind: 'a', a: 'x', b: 1, c: 2 })).toEqual({
      kind: 'a',
      a: 'x',
      b: 1,
    });
    expect(projector(json(z.union([z.string(), z.number()])))(5)).toBe(5);
  });

  it('follows $defs references and intersections', () => {
    const Item = z.object({ id: z.string() }).meta({ id: 'Item' });
    const project = projector(
      json(
        z.object({
          first: Item,
          all: z.array(Item),
          both: z.intersection(
            z.object({ a: z.string() }),
            z.object({ b: z.string() }),
          ),
        }),
      ),
    );
    expect(
      project({
        first: { id: '1', x: 1 },
        all: [{ id: '2', y: 2 }],
        both: { a: 'a', b: 'b', c: 'c' },
      }),
    ).toEqual({
      first: { id: '1' },
      all: [{ id: '2' }],
      both: { a: 'a', b: 'b' },
    });
  });

  it('trims recursive schemas and tuples', () => {
    interface Node {
      name: string;
      children: Node[];
    }
    const Tree: z.ZodType<Node> = z.object({
      name: z.string(),
      get children() {
        return z.array(Tree);
      },
    });
    const project = projector(json(Tree));
    expect(
      project({
        name: 'r',
        x: 1,
        children: [{ name: 'c', y: 2, children: [] }],
      }),
    ).toEqual({ name: 'r', children: [{ name: 'c', children: [] }] });
    const pair = projector(
      json(z.tuple([z.object({ a: z.number() }), z.string()])),
    );
    expect(pair([{ a: 1, b: 2 }, 's'])).toEqual([{ a: 1 }, 's']);
  });

  it('trims what a toJSON method returns', () => {
    class Row {
      toJSON() {
        return { id: 'r1', password: 'p' };
      }
    }
    const project = projector(json(z.object({ id: z.string() })));
    expect(project(new Row())).toEqual({ id: 'r1' });
  });

  it('keeps any value a schema says nothing about', () => {
    expect(projector({})({ a: 1 })).toEqual({ a: 1 });
    expect(projector({ type: 'object' })({ a: 1 })).toEqual({ a: 1 });
  });
});
