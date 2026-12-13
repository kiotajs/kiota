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

  it('rejects extra fields with strictReturns on, naming them first', () => {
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
    const errors = ts.getPreEmitDiagnostics(program).map((d) => ({
      file: d.file?.fileName.split('/').at(-1),
      line:
        d.file && d.start !== undefined
          ? d.file.getLineAndCharacterOfPosition(d.start).line + 1
          : 0,
      text: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    }));
    expect(errors.filter((error) => error.file !== 'messages.ts')).toEqual([]);

    // Each error names the fields in the first property of the type it
    // reports, which TypeScript keeps however much it truncates.
    const messages = errors.filter((error) => error.file === 'messages.ts');
    expect(messages.map((error) => error.line)).toEqual([17, 22, 30]);
    const [one, two, wrong] = messages.map((error) => error.text);
    expect(one).toContain(
      `'{ readonly "kiota: the 200 response has a field its schema doesn't list: product.handle":`,
    );
    expect(two).toMatch(
      /'\{ readonly "kiota: the 200 response has fields its schema doesn't list: (total, variants\.stock|variants\.stock, total)":/,
    );
    expect(wrong).toContain(
      `'{ readonly "kiota: the handler returns a body its responses do not document":`,
    );
  }, 60_000);
});
