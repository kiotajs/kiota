import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// The codemod is plain JavaScript, to run without a build.
// @ts-expect-error: it has no declarations.
import { moveOptions as untyped } from '../codemods/route-options.mjs';

const moveOptions = untyped as (text: string) => {
  text: string;
  unsure: number[];
};

describe('The route-options codemod', () => {
  it.each([
    [
      "app.post('/users', service(CreateUser), { body: NewUser });",
      "app.post('/users', { body: NewUser }, service(CreateUser));",
    ],
    [
      "app.route('PUT', '/a', () => 'x', { docs: {} }).get('/b', show, {});",
      "app.route('PUT', '/a', { docs: {} }, () => 'x').get('/b', {}, show);",
    ],
    [
      "app.get('/', { handle: () => 'x' }, { docs });",
      "app.get('/', { docs }, { handle: () => 'x' });",
    ],
    [
      "app.get(\n  '/a',\n  // Says hello.\n  () => 'x',\n  { query: Page },\n);",
      "app.get(\n  '/a',\n  { query: Page },\n  // Says hello.\n  () => 'x',\n);",
    ],
    [
      "app.get('/', home, { ...shared, docs, ...more });",
      "app.get('/', { ...shared, docs, ...more }, home);",
    ],
    [
      "app.get('/a', () => { inner.get('/b', b, { docs }); }, { body });",
      "app.get('/a', { body }, () => { inner.get('/b', { docs }, b); });",
    ],
  ])('moves the options before the handler: %s', (before, after) => {
    expect(moveOptions(before)).toEqual({ text: after, unsure: [] });
    // Running it twice changes nothing more.
    expect(moveOptions(after)).toEqual({ text: after, unsure: [] });
  });

  it('leaves other calls alone', () => {
    const text = [
      "app.get('/', () => 'x');",
      "app.group('/a', { docs }, (a) => a.get('/', home));",
      "map.get('a');",
      "client.post('/a', { body }, retry => retry);",
    ].join('\n');
    expect(moveOptions(text)).toEqual({ text, unsure: [] });
  });

  it('lists the calls it cannot tell about', () => {
    const text = [
      "app.get('/', home, options);",
      "axios.post('/a', data, { headers });",
      "app.get('/', home, { ...shared });",
      "axios.post('/a', data, { ...shared, headers });",
    ].join('\n');
    expect(moveOptions(text)).toEqual({ text, unsure: [1, 2, 3, 4] });
  });

  it('changes the files it is given, and says what it did', () => {
    const folder = mkdtempSync(join(tmpdir(), 'kiota-codemod-'));
    try {
      const file = join(folder, 'app.ts');
      writeFileSync(file, "app.get('/', home, {});\napp.get('/', a, b);\n");
      const output = execFileSync(
        process.execPath,
        [join(import.meta.dirname, '../codemods/route-options.mjs'), folder],
        { encoding: 'utf8' },
      );
      expect(readFileSync(file, 'utf8')).toBe(
        "app.get('/', {}, home);\napp.get('/', a, b);\n",
      );
      expect(output).toBe(`changed ${file}\nlook at ${file}:2\n`);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
