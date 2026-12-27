// Copies the documentation and the example application into the core's
// `dist/`, so that they are published with it: a coding agent then reads the
// pages of the version an app has installed, in
// `node_modules/@kiotajs/core/dist/docs/`. The folders keep their places
// beside each other, so the links between the pages work as they are.
//
//   node scripts/package-docs.mjs   (part of `pnpm run build`)
import { cpSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'packages/core/dist');

for (const folder of ['docs', 'examples']) {
  rmSync(join(dist, folder), { recursive: true, force: true });
}
cpSync(join(root, 'docs'), join(dist, 'docs'), { recursive: true });
// Not its package.json, which only works in the workspace.
for (const part of ['README.md', 'src', 'test']) {
  cpSync(
    join(root, 'examples/library', part),
    join(dist, 'examples/library', part),
    { recursive: true },
  );
}
