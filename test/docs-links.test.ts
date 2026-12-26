import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The repository's own pages, as the packages' READMEs link to them from npm. */
const home = 'https://github.com/kiotajs/kiota/blob/main/';

/** A page without its code blocks, where a `#` or a `](` means something else. */
const textOf = (page: string): string =>
  readFileSync(page, 'utf8').replace(/```[\s\S]*?```/g, '');

/** The anchors GitHub gives a page's headings. */
function anchorsOf(page: string): Set<string> {
  const headings = textOf(page).matchAll(/^#+ (.*)$/gm);
  return new Set(
    Array.from(headings, ([, heading = '']) =>
      heading
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-'),
    ),
  );
}

it('Links in the documentation lead to a page and a heading that exist', () => {
  const pages = [
    '*.md',
    'docs/**/*.md',
    'packages/*/README.md',
    'examples/*/README.md',
    'website/*.md',
  ].flatMap((pattern) => globSync(pattern, { cwd: root }));
  expect(pages.length).toBeGreaterThan(20);

  const broken = pages.flatMap((page) =>
    Array.from(
      textOf(join(root, page)).matchAll(/\]\(([^)\s]+)\)/g),
      ([, link = '']) => link,
    )
      .filter((link) => link.startsWith(home) || !/^[a-z]+:/.test(link))
      .filter((link) => {
        const [path = '', anchor] = link.replace(home, `${root}/`).split('#');
        const target =
          path === '' ? join(root, page) : resolve(root, dirname(page), path);
        if (!existsSync(target)) return true;
        return anchor !== undefined && !anchorsOf(target).has(anchor);
      })
      .map((link) => `${page}: ${link}`),
  );
  expect(broken).toEqual([]);
});
