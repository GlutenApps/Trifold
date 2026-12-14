// Build-time only. Runs every content fetch step in order (DESIGN.md §6.1 and §6.8):
//   1. Open5e SRD snapshot  → resources/srd-*.jsonl + srd-manifest.json
//   2. game-icons SVG set   → resources/icons/glyphs.json + credits.json + manifest.json
//   3. sample campaign      → resources/sample/greyford.trifold-campaign (local; needs step 1)
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const steps = [
  ['Open5e SRD snapshot', join(here, 'fetch-open5e.ts')],
  ['game-icons SVG set', join(here, 'fetch-game-icons.ts')],
  ['sample campaign', join(here, 'build-sample.ts')],
];

for (const [label, script] of steps) {
  console.log(`== ${label}`);
  // Flags such as --update go to each step.
  const args = ['--import', 'tsx', script!, ...process.argv.slice(2)];
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
