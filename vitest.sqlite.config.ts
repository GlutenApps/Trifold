import { defineConfig } from 'vitest/config';

/**
 * Tests that open a real SQLite file. better-sqlite3 is built for Electron's Node, not the
 * system's, so `scripts/test-sqlite.mjs` runs Vitest under Electron with this config; the plain
 * run (`vitest.config.ts`) leaves these files out.
 */
export default defineConfig({
  test: {
    name: 'sqlite',
    environment: 'node',
    testTimeout: 15_000,
    include: ['apps/desktop/src/main/**/*.sqlite.test.ts'],
    // One process: the tests are few, and a worker must be Electron's Node too.
    pool: 'forks',
    fileParallelism: false,
  },
});
