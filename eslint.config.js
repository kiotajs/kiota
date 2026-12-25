// @ts-check
import { posix } from 'node:path';
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * The core's layers, lowest first. A file imports from its own layer and
 * those before it, so each can be read without the ones after it.
 */
const layers = [
  ['di/**'],
  ['app/errors', 'app/log', 'app/stop-signal', 'app/http/**'],
  ['app/config', 'app/engine', 'app/node/**'],
  ['app/request/**'],
  ['app/routing/**'],
  ['app/application-options', 'app/application'],
  ['app/index', 'index', 'engine'],
];

const core = 'packages/core/src/';

/** Names an import by where it resolves, whatever `../` it is written with. */
/** @type {import('eslint').Rule.RuleModule} */
const layerOrder = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      up: 'This layer must not depend on {{ target }}, which is above it: see `layers` in eslint.config.js.',
      unknown: 'Add {{ file }} to `layers` in eslint.config.js.',
    },
  },
  create(context) {
    const layerOf = (/** @type {string} */ file) =>
      layers.findIndex((globs) =>
        globs.some((glob) =>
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
      if (layerOf(target) > own) {
        context.report({
          loc: node.source?.loc ?? { line: 1, column: 0 },
          messageId: 'up',
          data: { target },
        });
      }
    };
    return {
      Program() {
        if (own === -1) {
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
  { ignores: ['**/dist/', 'coverage/', 'test/.docs/', 'test/.docs-node/'] },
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
