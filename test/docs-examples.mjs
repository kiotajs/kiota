// Finds the TypeScript examples in the docs, for `docs.test.ts` (which
// type-checks and runs them under Vitest) and `docs-node.mjs` (which runs
// them on plain Node.js). Plain JavaScript, so Node.js runs it as it is.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The Markdown files whose examples are checked, relative to `root`. */
export function docFiles(root) {
  return [
    'README.md',
    'website/index.md',
    'packages/core/README.md',
    'packages/express/README.md',
    'packages/fastify/README.md',
    'packages/openapi/README.md',
    ...readdirSync(join(root, 'docs'), { recursive: true, encoding: 'utf8' })
      .map((file) => `docs/${file.replaceAll('\\', '/')}`)
      .filter((file) => file.endsWith('.md'))
      .sort(),
  ];
}

/**
 * The ```ts blocks of `doc`, except those marked `no-check` (they need
 * files that don't exist here). `run` is false for a block marked `no-run`.
 */
export function extractExamples(root, doc) {
  const text = readFileSync(join(root, doc), 'utf8');
  const fence = /^( *)```ts([^\n]*)\n([\s\S]*?)^\1```$/gm;
  const examples = [];
  for (const match of text.matchAll(fence)) {
    const [, indent = '', info = '', body = ''] = match;
    const flags = info.trim().split(/\s+/);
    if (flags.includes('no-check')) continue;
    const line = text.slice(0, match.index).split('\n').length;
    // Examples import the packages by name, as an app would.
    const code = body
      .split('\n')
      .map((l) => l.slice(indent.length))
      .join('\n');
    examples.push({
      name: `${doc}:${String(line)}`,
      id: `${doc.replace(/\W/g, '_')}_${String(line)}`,
      // `export {}` makes every block a module, so top-level await works
      // and names don't clash between blocks.
      code: `${code}\nexport {};\n`,
      run: !flags.includes('no-run'),
    });
  }
  return examples;
}
