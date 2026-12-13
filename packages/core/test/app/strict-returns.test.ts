import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ExtraFields } from '../../src/index.js';

describe('Strict handler returns', () => {
  it('names the fields a body has that its schema does not list', () => {
    expectTypeOf<
      ExtraFields<
        { id: string; total: number; items: { sku: string; qty: number }[] },
        { id: string; items: { sku: string }[] }
      >
    >().toEqualTypeOf<'total' | 'items.qty'>();
    expectTypeOf<
      ExtraFields<{ id: string; why?: never }, { id: string }>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      ExtraFields<{ a: number }, Record<string, unknown>>
    >().toEqualTypeOf<never>();
  });

  it('rejects extra fields with strictReturns on', () => {
    // The fixture sets a program-wide type setting, so it is compiled on
    // its own; its `@ts-expect-error`s fail it if the check misses one.
    const config = fileURLToPath(
      new URL('../strict-returns/tsconfig.json', import.meta.url),
    );
    const read = ts.readConfigFile(config, (path) => ts.sys.readFile(path));
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      ts.sys,
      fileURLToPath(new URL('../strict-returns/', import.meta.url)),
    );
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const messages = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(messages).toEqual([]);
  }, 60_000);
});
