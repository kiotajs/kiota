import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import type { DefaultTheme, MarkdownRenderer } from 'vitepress';

/** Where the repository's Markdown files go on the website. */
export const rewrites: Record<string, string> = {
  'website/index.md': 'index.md',
  'docs/README.md': 'docs.md',
  'docs/di/README.md': 'di/index.md',
  'examples/library/README.md': 'library-example.md',
  'docs/:page.md': ':page.md',
  'docs/di/:page.md': 'di/:page.md',
};

/** The website's page for a file of the repository, or undefined for none. */
function pageOf(file: string): string | undefined {
  const own = rewrites[file];
  if (own !== undefined) return `/${own.replace(/index\.md$/, '')}`;
  return /^docs\/.*\.md$/.test(file) ? file.slice('docs'.length) : undefined;
}

/**
 * Where a link in `file` leads on the website. The pages link to each other,
 * and to code, by their paths in the repository, so that they work on GitHub:
 * a page becomes its page here, and any other file is shown on GitHub.
 */
function resolveLink(file: string, link: string): string {
  if (/^([a-z]+:|#|\/)/i.test(link)) return link;
  const [path = '', anchor] = link.split('#');
  const target = posix.join(posix.dirname(file), path);
  const page =
    pageOf(target) ?? `https://github.com/kiotajs/kiota/blob/main/${target}`;
  return anchor === undefined ? page : `${page}#${anchor}`;
}

/** Makes the Markdown renderer resolve links from the repository's `root`. */
export function resolveLinks(md: MarkdownRenderer, root: string): void {
  md.core.ruler.push('repository-links', (state) => {
    // `path` is where the page goes, and `realPath` the file it is made from.
    const { path, realPath } = state.env as {
      path?: string;
      realPath?: string;
    };
    const source = realPath ?? path;
    if (source === undefined) return;
    const file = posix.relative(root, source);
    for (const token of state.tokens) {
      for (const child of token.children ?? []) {
        if (child.type !== 'link_open') continue;
        const href = child.attrGet('href');
        if (href !== null) child.attrSet('href', resolveLink(file, href));
      }
    }
  });
}

/** The anchor GitHub gives a heading, which the pages' links use. */
export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/**
 * The sidebar, read from the contents page (docs/README.md): a group for each
 * heading, with the links of its list. So a page added there is added here.
 */
export function sidebar(root: string): DefaultTheme.SidebarItem[] {
  const contents = readFileSync(posix.join(root, 'docs/README.md'), 'utf8');
  const groups: (DefaultTheme.SidebarItem & {
    items: DefaultTheme.SidebarItem[];
  })[] = [];
  for (const line of contents.split('\n')) {
    const heading = /^## (.*)$/.exec(line)?.[1];
    if (heading !== undefined) groups.push({ text: heading, items: [] });
    const [, indent, text, link] =
      /^( *)- \[([^\]]+)\]\(([^)]+)\)/.exec(line) ?? [];
    const items = groups.at(-1)?.items;
    if (text === undefined || link === undefined || items === undefined) {
      continue;
    }
    const item = { text, link: resolveLink('docs/README.md', link) };
    const parent = items.at(-1);
    if (indent === '' || parent === undefined) items.push(item);
    else (parent.items ??= []).push(item);
  }
  return groups;
}

/** Pages that are no use as Markdown: the home page, and the one for a 404. */
const withoutMarkdown = ['index.md', '404.md'];

/** The file with a page's Markdown, such as `routing.md`, or undefined for none. */
export function markdownOf(page: string): string | undefined {
  const file = page === '' || page.endsWith('/') ? `${page}index.md` : page;
  return withoutMarkdown.includes(file) ? undefined : file;
}

/**
 * Writes what coding agents read into `outDir`: the Markdown of each page made
 * from `files`, beside its HTML (`/routing.md`), and `llms.txt`, which lists
 * them (https://llmstxt.org). `url` is the website's address, ending in `/`.
 */
export function writeMarkdown(
  root: string,
  outDir: string,
  files: readonly string[],
  url: string,
  summary: string,
): void {
  const read = (file: string) => readFileSync(posix.join(root, file), 'utf8');
  for (const file of files) {
    const target = markdownOf(pageOf(file)?.slice(1) ?? '');
    if (target === undefined) continue;
    const out = posix.join(outDir, target);
    mkdirSync(posix.dirname(out), { recursive: true });
    writeFileSync(out, absoluteLinks(read(file), file, url));
  }

  const contents = read('docs/README.md');
  // Each page on one line, as readers of llms.txt expect: docs/ wraps them.
  const groups = contents
    .slice(contents.indexOf('\n## '))
    .replace(/\n +(?=[^\s-])/g, ' ');
  writeFileSync(
    posix.join(outDir, 'llms.txt'),
    `# kiota

> ${summary}

Before you write kiota code, read [Coding agents](${url}agents.md): the rules, the common mistakes, and which page to read
for each task. A whole application to take patterns from is at https://github.com/kiotajs/kiota/tree/main/examples/library.

These pages describe the latest release. For an older one, read them at its tag on GitHub:
\`https://github.com/kiotajs/kiota/tree/@kiotajs/core@<version>/docs\`.
${absoluteLinks(groups, 'docs/README.md', url)}`,
  );
}

/** `text`, from `file`, with its links leading to the Markdown of other pages. */
function absoluteLinks(text: string, file: string, url: string): string {
  // Code comes first in the pattern, so that nothing in it counts as a link.
  return text.replace(
    /^( *)```[\s\S]*?^\1```$|`[^`]*`|\]\(([^)\s]+)\)/gm,
    (match, _indent, link?: string) => {
      if (link === undefined) return match;
      const target = resolveLink(file, link);
      if (!target.startsWith('/')) return `](${target})`;
      const [path = '', anchor] = target.slice(1).split('#');
      const page = markdownOf(path) ?? '';
      return `](${url}${page}${anchor === undefined ? '' : `#${anchor}`})`;
    },
  );
}
