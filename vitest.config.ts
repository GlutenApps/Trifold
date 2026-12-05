import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          // Main-process tests write real files (temp → fsync → rename); hosted CI runners can
          // take several seconds for that, past the 5 s default.
          testTimeout: 15_000,
          include: [
            'packages/**/*.test.ts',
            'apps/desktop/src/main/**/*.test.ts',
            'apps/desktop/src/preload/**/*.test.ts',
            'apps/desktop/*.test.ts',
          ],
          // These open a real SQLite file and run under Electron's Node (vitest.sqlite.config.ts).
          exclude: ['**/node_modules/**', '**/*.sqlite.test.ts'],
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'renderer',
          environment: 'jsdom',
          // A component test's first render loads and transforms most of the app; on a loaded
          // machine that alone can pass the 5 s default.
          testTimeout: 15_000,
          include: [
            'apps/desktop/src/renderer/**/*.test.{ts,tsx}',
            'apps/desktop/src/web/**/*.test.{ts,tsx}',
            'apps/desktop/src/playerUi/**/*.test.{ts,tsx}',
          ],
          setupFiles: ['apps/desktop/src/renderer/test/setup.ts'],
        },
      },
    ],
  },
});
