import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { licenseCollector } from './licenseCollector';

/**
 * The player connector's browser client (ADR 0043): a small React page the table server serves
 * from `out/web`. Built beside the Electron bundles, so its version always matches the app's.
 * `pnpm dev` runs this with `--watch`, so a phone reload picks up a change.
 */
const { version } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
  version: string;
};

export default defineConfig({
  root: resolve(__dirname, 'src/web'),
  base: '/',
  // The version the page says in its hello and compares with the table's (playerUi/version.ts).
  define: { __TRIFOLD_VERSION__: JSON.stringify(version) },
  plugins: [react(), licenseCollector('web')],
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
    // Safari 15.4 is the oldest the page runs on: it calls Array.prototype.at and
    // createImageBitmap, which the build does not polyfill (it only lowers syntax).
    target: ['es2020', 'safari15.4'],
    // Small enough to inline nothing: the server's CSP allows only same-origin files.
    assetsInlineLimit: 0,
  },
});
