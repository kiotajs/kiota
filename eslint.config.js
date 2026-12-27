// @ts-check
import { posix } from 'node:path';
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * The core's layers. A file imports from its own layer and the ones it
 * `uses`, so each can be read without the rest: what HTTP says is in `http`,
 * which knows neither the application nor any server, and `app` and `node`
 * know nothing of each other.
 */
const layers = {
  base: { files: ['roster'], uses: [] },
  di: { files: ['di/**'], uses: ['base'] },
  http: { files: ['errors', 'http/**'], uses: [] },
  contract: { files: ['engine/contract'], uses: ['di', 'http'] },
  node: { files: ['node/**'], uses: ['base', 'di', 'http', 'contract'] },
  parts: {
    files: ['app/address', 'app/config', 'app/log', 'app/stop-signal'],
    uses: ['di', 'http', 'contract'],
  },
  request: {
    files: ['app/request/**'],
    uses: ['di', 'http', 'contract', 'parts'],
  },
  routing: {
    files: ['app/routing/**'],
    uses: ['di', 'http', 'contract', 'parts', 'request'],
  },
  app: {
    files: ['app/application-options', 'app/application', 'app/lifecycle'],
    uses: ['di', 'http', 'contract', 'parts', 'request', 'routing'],
  },
  testing: {
    files: ['testing/**'],
    uses: ['di', 'http', 'parts', 'request'],
  },
  entries: {
    files: ['app/index', 'index', 'engine/index'],
    uses: ['di', 'http', 'contract', 'parts', 'request', 'routing', 'app'],
  },
};

const core = 'packages/core/src/';

/** Names an import by where it resolves, whatever `../` it is written with. */
/** @type {import('eslint').Rule.RuleModule} */
const layerOrder = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      uses: 'The {{ layer }} layer does not use {{ target }}: see `layers` in eslint.config.js.',
      unknown: 'Add {{ file }} to `layers` in eslint.config.js.',
    },
  },
  create(context) {
    const layerOf = (/** @type {string} */ file) =>
      Object.entries(layers).find(([, { files }]) =>
        files.some((glob) =>
          glob.endsWith('/**')
            ? file.startsWith(glob.slice(0, -2))
            : file === glob,
        ),
      );
    const path = context.filename.replaceAll('\\', '/');
    const file = path
      .slice(path.lastIndexOf(core) + core.length)
      .replace(/\.ts$/, '');
    const own = layerOf(file);
    /** @param {{ source?: import('estree').Literal | null }} node */
    const check = (node) => {
      const source = node.source?.value;
      if (typeof source !== 'string' || !source.startsWith('.')) return;
      const target = posix
        .join(posix.dirname(file), source)
        .replace(/\.js$/, '');
      if (own === undefined) return;
      const [layer, { uses }] = own;
      const used = layerOf(target)?.[0] ?? target;
      if (used !== layer && !uses.some((name) => name === used)) {
        context.report({
          loc: node.source?.loc ?? { line: 1, column: 0 },
          messageId: 'uses',
          data: { layer, target },
        });
      }
    };
    return {
      Program() {
        if (own === undefined) {
          context.report({
            loc: { line: 1, column: 0 },
            messageId: 'unknown',
            data: { file },
          });
        }
      },
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/',
      // Run in the projects that agents make, not here (see its README).
      'benchmarks/agents/',
      'coverage/',
      'test/.docs/',
      'test/.docs-node/',
      'website/.vitepress/cache/',
      'website/.vitepress/.temp/',
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.js'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // `this: void` marks a method that can be called detached, such as
      // `call.readBody`, so `({ readBody }) => ...` passes
      // `unbound-method`.
      '@typescript-eslint/no-invalid-void-type': [
        'error',
        { allowAsThisParameter: true },
      ],
    },
  },
  {
    files: [`${core}**`],
    plugins: { layering: { rules: { order: layerOrder } } },
    rules: { 'layering/order': 'error' },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
