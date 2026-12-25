// Keeps a record of the packages' public API in `test/api/`, one file for
// each entry, so that a change to it shows in review and none goes unseen.
// It is read from the built declarations, which are what an app compiles
// against, without their comments. Build first: `pnpm run build`.
//
//   node test/api.mjs            fails when the API isn't the recorded one
//   node test/api.mjs --update   records it as it is now
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every entry a package exports: the name it is imported by, and its declarations. */
const entries = globSync('packages/*/package.json', { cwd: root })
  .sort()
  .flatMap((path) => {
    const { name, exports } = JSON.parse(
      readFileSync(join(root, path), 'utf8'),
    );
    return Object.entries(exports)
      .filter(([, target]) => target.types !== undefined)
      .map(([subpath, target]) => ({
        name: name + subpath.slice(1),
        file: join(root, dirname(path), target.types),
      }));
  });

const program = ts.createProgram(
  entries.map(({ file }) => file),
  {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2023,
    lib: ['lib.es2023.d.ts', 'lib.esnext.disposable.d.ts'],
    types: ['node'],
    strict: true,
  },
);
const checker = program.getTypeChecker();
const printer = ts.createPrinter({ removeComments: true });

const original = (symbol) =>
  symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;

/** What each entry exports, by name. */
const exported = new Map(
  entries.map((entry) => {
    const source = program.getSourceFile(entry.file);
    const module = source && checker.getSymbolAtLocation(source);
    if (module === undefined) {
      throw new Error(
        `${entry.file} is missing: run \`pnpm run build\` first.`,
      );
    }
    const names = checker
      .getExportsOfModule(module)
      .map((symbol) => [symbol.name, original(symbol)]);
    return [entry.name, new Map(names)];
  }),
);
/** The first entry that exports a symbol, for the entries that export it again. */
const homes = new Map();
for (const [name, symbols] of exported) {
  for (const symbol of symbols.values()) {
    if (!homes.has(symbol)) homes.set(symbol, name);
  }
}

const isOurs = (declaration) =>
  /[\\/]packages[\\/][^\\/]+[\\/]dist[\\/]/.test(
    declaration.getSourceFile().fileName,
  );

/** The statements that declare `symbol`: several for an overloaded function. */
function statementsOf(symbol) {
  return (symbol.declarations ?? []).map((declaration) =>
    ts.isVariableDeclaration(declaration)
      ? declaration.parent.parent
      : declaration,
  );
}

/** The types of the packages that `node` names and no entry exports. */
function unexportedIn(node, found = new Set()) {
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    const named = symbol && original(symbol);
    const declaration = named?.declarations?.[0];
    if (
      declaration !== undefined &&
      ts.isSourceFile(declaration.parent) &&
      isOurs(declaration) &&
      !homes.has(named)
    ) {
      found.add(named);
    }
  }
  ts.forEachChild(node, (child) => void unexportedIn(child, found));
  return found;
}

function print(symbol) {
  return statementsOf(symbol)
    .map((node) =>
      printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()),
    )
    .join('\n');
}

async function describe({ name }) {
  const symbols = [...exported.get(name)].sort(([a], [b]) => (a < b ? -1 : 1));
  const again = symbols.filter(([, symbol]) => homes.get(symbol) !== name);
  const own = symbols.filter(([, symbol]) => homes.get(symbol) === name);

  // What the exported declarations name without exporting, and so on.
  const unexported = new Set();
  const queue = own.map(([, symbol]) => symbol);
  for (let symbol; (symbol = queue.shift());) {
    for (const node of statementsOf(symbol)) {
      for (const named of unexportedIn(node)) {
        if (unexported.has(named)) continue;
        unexported.add(named);
        queue.push(named);
      }
    }
  }

  const code = [
    ...again.map(
      ([as, symbol]) =>
        `export { ${symbol.name === as ? as : `${symbol.name} as ${as}`} } from '${homes.get(symbol)}';`,
    ),
    ...own.map(([, symbol]) => print(symbol)),
  ].join('\n\n');
  const rest = [...unexported]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map(print)
    .join('\n\n');
  const text = [
    `# \`${name}\``,
    "The public API, recorded by `pnpm run api`. Don't edit it by hand.",
    `\`\`\`ts\n${code}\n\`\`\``,
    ...(rest === ''
      ? []
      : ['Named by the above, and not exported:', `\`\`\`ts\n${rest}\n\`\`\``]),
  ].join('\n\n');
  return prettier.format(text, {
    ...(await prettier.resolveConfig(join(root, 'README.md'))),
    parser: 'markdown',
  });
}

const recorded = join(root, 'test', 'api');
const update = process.argv.includes('--update');
const outDir = update ? recorded : mkdtempSync(join(tmpdir(), 'kiota-api-'));
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const entry of entries) {
  const file = `${entry.name.replace('@kiotajs/', '').replaceAll('/', '-')}.md`;
  writeFileSync(join(outDir, file), await describe(entry));
}

if (update) {
  console.log(`Recorded the API of ${String(entries.length)} entries.`);
} else {
  const { status } = spawnSync(
    'git',
    ['diff', '--no-index', '--exit-code', recorded, outDir],
    { stdio: 'inherit' },
  );
  rmSync(outDir, { recursive: true, force: true });
  if (status === 0) {
    console.log(`The API of ${String(entries.length)} entries is as recorded.`);
  } else {
    console.error(
      'The public API changed. If you meant it to, run `pnpm run api`, commit test/api, and say so in the changeset.',
    );
    process.exitCode = 1;
  }
}
