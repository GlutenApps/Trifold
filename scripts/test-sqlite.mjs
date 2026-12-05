// Runs the tests that open a real SQLite file (`*.sqlite.test.ts`) under Electron's own Node.
// better-sqlite3 is rebuilt for Electron (scripts/rebuild-native.mjs), so the system's Node
// cannot load it; Electron started with ELECTRON_RUN_AS_NODE is a plain Node that can.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fromDesktop = createRequire(join(root, 'apps', 'desktop', 'package.json'));
const fromRoot = createRequire(join(root, 'package.json'));

// The electron package's main export is the path of its binary.
const electron = fromDesktop('electron');
const vitest = join(dirname(fromRoot.resolve('vitest/package.json')), 'vitest.mjs');

const result = spawnSync(
  electron,
  [vitest, 'run', '--config', 'vitest.sqlite.config.ts', ...process.argv.slice(2)],
  { cwd: root, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
);
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
