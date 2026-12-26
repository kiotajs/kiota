import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Tests import the packages' source (the `@kiotajs/source` export
// condition), so they run without a build.
const conditions = ['@kiotajs/source', ...defaultServerConditions];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'test/**/*.test.ts'],
    // Apps log to `console` by default; keep their start-up line out of
    // the test output.
    onConsoleLog: (log) => !log.startsWith('Listening on '),
    // With `--coverage`. The floors are just under what the tests cover, so
    // that code without tests shows. Raise them when the numbers go up.
    coverage: {
      include: ['packages/*/src/**'],
      reporter: ['text-summary', 'html'],
      thresholds: { statements: 96, branches: 93, functions: 96, lines: 97 },
    },
  },
});
