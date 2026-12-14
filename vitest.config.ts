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
  },
});
