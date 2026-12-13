// Runs every docs example on the Node.js running this script, as an app
// would run: compiled to JavaScript with nothing lowered (TypeScript's
// types removed, its syntax kept), against the packages' built `dist/`.
// Vitest compiles what it runs, so it would hide syntax this Node.js lacks
// (such as `await using` on Node.js 22). Build first: `pnpm run build`.
//
//   node test/docs-node.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { docFiles, extractExamples } from './docs-examples.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'test', '.docs-node');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const examples = docFiles(root)
  .flatMap((doc) => extractExamples(root, doc))
  .filter((example) => example.run)
  .map((example) => {
    const { outputText } = ts.transpileModule(example.code, {
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
      },
    });
    const file = join(outDir, `${example.id}.mjs`);
    writeFileSync(file, outputText);
    return { ...example, file };
  });

function run({ file }) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [file], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 30_000,
    });
    let stderr = '';
    child.on('error', (error) => {
      done(String(error));
    });
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code, signal) => {
      done(code === 0 ? undefined : stderr || `exited with ${signal ?? code}`);
    });
  });
}

const failures = [];
const queue = [...examples];
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (let example; (example = queue.shift());) {
      const error = await run(example);
      if (error !== undefined) failures.push({ ...example, error });
    }
  }),
);

for (const { name, error } of failures) {
  console.error(`✗ ${name}\n${error.trim().replace(/^/gm, '    ')}\n`);
}
console.log(
  `${String(examples.length - failures.length)} of ${String(examples.length)} examples ran on Node.js ${process.version}.`,
);
if (failures.length > 0) process.exitCode = 1;
