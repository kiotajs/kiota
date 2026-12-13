import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Keeps the examples in docs/ true to the code: every ```ts block is
 * type-checked, and every one not marked `no-run` is run. A block marked
 * `no-check` is skipped (it needs files that don't exist here).
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docs = [
  'README.md',
  'packages/core/README.md',
  'packages/express/README.md',
  'packages/openapi/README.md',
  ...readdirSync(join(root, 'docs'), { recursive: true, encoding: 'utf8' })
    .map((file) => `docs/${file.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.md'))
    .sort(),
];
const outDir = join(root, 'test', '.docs');

interface Example {
  readonly name: string;
  readonly file: string;
  readonly run: boolean;
}

function extract(doc: string): Example[] {
  const text = readFileSync(join(root, doc), 'utf8');
  const fence = /^( *)```ts([^\n]*)\n([\s\S]*?)^\1```$/gm;
  const examples: Example[] = [];
  for (const match of text.matchAll(fence)) {
    const [, indent = '', info = '', body = ''] = match;
    const flags = info.trim().split(/\s+/);
    if (flags.includes('no-check')) continue;
    const line = text.slice(0, match.index).split('\n').length;
    // Examples import the packages by name, as an app would; the workspace
    // links them, and the tests resolve them to their source.
    const code = body
      .split('\n')
      .map((l) => l.slice(indent.length))
      .join('\n');
    const name = `${doc}:${String(line)}`;
    const file = join(outDir, `${doc.replace(/\W/g, '_')}_${String(line)}.ts`);
    examples.push({ name, file, run: !flags.includes('no-run') });
    // `export {}` makes every block a module, so top-level await works and
    // names don't clash between blocks.
    writeFileSync(file, `${code}\nexport {};\n`);
  }
  return examples;
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const examples = docs.flatMap(extract);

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
      options,
    );
    const diagnostics = ts.getPreEmitDiagnostics(program).map((d) => {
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
