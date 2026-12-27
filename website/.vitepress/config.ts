import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type HeadConfig } from 'vitepress';
import {
  markdownOf,
  resolveLinks,
  rewrites,
  sidebar,
  slugify,
  writeMarkdown,
} from './pages.js';

const root = fileURLToPath(new URL('../..', import.meta.url))
  .replaceAll('\\', '/')
  .replace(/\/$/, '');

const { version } = JSON.parse(
  readFileSync(resolve(root, 'packages/core/package.json'), 'utf8'),
) as { version: string };

// Where the website is served. The deploy workflow sets both from the
// repository's Pages settings, so a custom domain needs no change here.
const origin = process.env.SITE_ORIGIN ?? 'https://kiotajs.github.io';
const base = `${(process.env.SITE_BASE ?? '/kiota').replace(/\/$/, '')}/`;

const description =
  'A typed HTTP framework for Node.js, with services scoped to each request. Built for people and coding agents.';

export default defineConfig({
  title: 'kiota',
  description,
  lang: 'en',
  base,
  cleanUrls: true,
  // The pages stay in docs/, where GitHub shows them too.
  srcDir: root,
  srcExclude: [
    '!(docs|website|examples)/**',
    '*.md',
    'examples/*/!(README.md)',
  ],
  outDir: resolve(root, 'website/dist'),
  rewrites,
  // Links to an application the reader runs, as in "Creating a project".
  ignoreDeadLinks: 'localhostLinks',
  sitemap: { hostname: `${origin}${base}` },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}logo.svg` }],
    ['link', { rel: 'apple-touch-icon', href: `${base}apple-touch-icon.png` }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'kiota' }],
    // What a link to the website shows elsewhere, which needs the whole address.
    ['meta', { property: 'og:image', content: `${origin}${base}social.png` }],
    ['meta', { property: 'og:image:width', content: '1280' }],
    ['meta', { property: 'og:image:height', content: '640' }],
    [
      'meta',
      {
        property: 'og:image:alt',
        content: 'kiota: typed HTTP applications for Node.js',
      },
    ],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ],
  transformHead: ({ page, title, description: summary }) => {
    const markdown = markdownOf(page);
    return [
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: summary }],
      ...(markdown === undefined
        ? []
        : ([
            [
              'link',
              {
                rel: 'alternate',
                type: 'text/markdown',
                href: base + markdown,
              },
            ],
          ] satisfies HeadConfig[])),
    ];
  },
  // For coding agents: each page as Markdown, and llms.txt, which lists them.
  buildEnd: ({ outDir, pages }) => {
    writeMarkdown(root, outDir, pages, origin + base, description);
  },
  markdown: {
    anchor: { slugify },
    config: (md) => {
      resolveLinks(md, root);
    },
  },
  vite: {
    publicDir: resolve(root, 'website/public'),
    plugins: [
      {
        // The pages are outside website/, so Vite can't find Vue from them.
        // What renders them to HTML runs in website/, where Node.js does.
        name: 'vue-of-the-website',
        enforce: 'pre',
        resolveId: (id, _importer, { ssr }) =>
          ssr === true && /^vue(\/server-renderer)?$/.test(id)
            ? { id, external: true }
            : undefined,
      },
    ],
  },
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: 'Docs', link: '/getting-started', activeMatch: '^/(?!$)' },
      {
        text: `v${version}`,
        items: [
          {
            text: 'Changelog',
            link: 'https://github.com/kiotajs/kiota/blob/main/packages/core/CHANGELOG.md',
          },
          {
            text: 'Releases',
            link: 'https://github.com/kiotajs/kiota/releases',
          },
          {
            text: 'Contributing',
            link: 'https://github.com/kiotajs/kiota/blob/main/CONTRIBUTING.md',
          },
        ],
      },
    ],
    sidebar: sidebar(root),
    outline: [2, 3],
    search: { provider: 'local' },
    editLink: {
      pattern: 'https://github.com/kiotajs/kiota/edit/main/:path',
      text: 'Edit this page on GitHub',
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/kiotajs/kiota' },
      { icon: 'npm', link: 'https://www.npmjs.com/package/@kiotajs/core' },
    ],
    footer: { message: 'Released under the MIT License.' },
  },
});
