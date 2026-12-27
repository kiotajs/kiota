import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { docFiles, extractExamples } from './docs-examples.mjs';

/**
 * Keeps the examples in docs/ true to the code: every ```ts block is
 * type-checked, and every one not marked `no-run` is run. A block marked
 * `no-check` is skipped (it needs files that don't exist here). Vitest
 * compiles what it runs, so `docs-node.mjs` also runs them on plain Node.js.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'test', '.docs');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
// Examples import the packages by name, as an app would; the workspace
// links them, and the tests resolve them to their source.
const examples = docFiles(root)
  .flatMap((doc) => extractExamples(root, doc))
  .map((example) => {
    const file = join(outDir, `${example.id}.ts`);
    writeFileSync(file, example.code);
    return { ...example, file };
  });

describe('Documentation examples', () => {
  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('type-checks', () => {
    const configFile = ts.readConfigFile(join(root, 'tsconfig.json'), (path) =>
      ts.sys.readFile(path),
    );
    const { options } = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      root,
    );
    const program = ts.createProgram(
      examples.map((e) => e.file),
      // As getting-started.md sets it, so that each example works in a
      // project made that way. The packages' source may use more.
      { ...options, erasableSyntaxOnly: true },
    );
    const own = ts
      .getPreEmitDiagnostics(program)
      .filter(({ file }) => file?.fileName.startsWith(outDir) ?? true);
    const diagnostics = own.map((d) => {
      const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      if (d.file === undefined || d.start === undefined) return message;
      const { line } = d.file.getLineAndCharacterOfPosition(d.start);
      return `${d.file.fileName}:${String(line + 1)}: ${message}`;
    });
    expect(diagnostics).toEqual([]);
  }, 60_000);

  it.each(examples.filter((e) => e.run).map((e) => [e.name, e] as const))(
    'runs %s',
    async (_name, example) => {
      await import(pathToFileURL(example.file).href);
    },
  );
});
