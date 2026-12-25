import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Keeps the published `.d.ts` files to the public API: builds the
 * declarations as `pnpm build` does (in memory), then checks what the public
 * entry point reaches and compiles a consumer against it.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, '.declarations');
const entries = [
  'index.d.ts',
  'engine/index.d.ts',
  'node/index.d.ts',
  'testing/index.d.ts',
];

/** Modules that are implementation details: no public declaration may need them. */
const internal = [
  'di/disposal.d.ts',
  'di/instance-store.d.ts',
  'di/tracking-resolver.d.ts',
  'di/registry.d.ts',
  'di/resolution.d.ts',
  'di/build.d.ts',
  'di/graph.d.ts',
  'app/lifecycle.d.ts',
  'app/request/chain.d.ts',
  'app/request/dispatcher.d.ts',
  'app/request/run.d.ts',
  'app/routing/check-options.d.ts',
  'app/routing/table.d.ts',
];

const files = new Map<string, string>();

function buildOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(join(root, 'tsconfig.build.json'), (path) =>
    ts.sys.readFile(path),
  );
  const { options } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
  );
  // Built here as a plain program, not as part of the project build.
  delete options.composite;
  delete options.configFilePath;
  return options;
}

/** A compiler host that also sees the declarations built in memory. */
function host(options: ts.CompilerOptions): ts.CompilerHost {
  const base = ts.createCompilerHost(options);
  return {
    ...base,
    fileExists: (path) => files.has(path) || base.fileExists(path),
    directoryExists: (path) =>
      path === outDir ||
      path.startsWith(`${outDir}/`) ||
      (base.directoryExists?.(path) ?? true),
    readFile: (path) => files.get(path) ?? base.readFile(path),
    getSourceFile: (path, version, onError) => {
      const text = files.get(path);
      return text === undefined
        ? base.getSourceFile(path, version, onError)
        : ts.createSourceFile(path, text, version);
    },
  };
}

function diagnostics(program: ts.Program): string[] {
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
    if (d.file === undefined || d.start === undefined) return message;
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    return `${d.file.fileName}:${String(line + 1)}: ${message}`;
  });
}

/** Every declaration file the entry points reach through relative imports. */
function reachable(): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = files.get(join(outDir, file)) ?? '';
    for (const [, spec = ''] of text.matchAll(/from '(\.[^']+)\.js'/g)) {
      visit(join(dirname(file), `${spec}.d.ts`));
    }
  };
  entries.forEach(visit);
  return seen;
}

describe('Published declarations', () => {
  beforeAll(() => {
    const options = {
      ...buildOptions(),
      outDir,
      emitDeclarationOnly: true,
      declarationMap: false,
      sourceMap: false,
    };
    const program = ts.createProgram(
      entries.map((entry) => join(root, 'src', entry.replace('.d.ts', '.ts'))),
      options,
    );
    program.emit(undefined, (path, text) => {
      files.set(path, text);
    });
  }, 60_000);

  it('do not reach internal modules', () => {
    // A renamed file would no longer be guarded.
    expect(internal.filter((file) => !files.has(join(outDir, file)))).toEqual(
      [],
    );
    const reached = reachable();
    expect(reached).toContain('di/scope.d.ts');
    expect(internal.filter((file) => reached.has(file))).toEqual([]);
  });

  it('compile for a consumer, with Scope made only by createScope', () => {
    const consumer = join(outDir, 'consumer.ts');
    files.set(
      consumer,
      [
        "import { Container, Scope, Token } from './index.js';",
        'const container = new Container();',
        'const scope: Scope = container.createScope();',
        "scope.get(new Token<string>('name')).trim();",
        '// @ts-expect-error Scope has no public constructor.',
        'new Scope();',
        'export {};',
      ].join('\n'),
    );
    const options: ts.CompilerOptions = {
      ...buildOptions(),
      noEmit: true,
      rootDir: outDir,
    };
    const program = ts.createProgram([consumer], options, host(options));
    expect(diagnostics(program)).toEqual([]);
  }, 60_000);
});
