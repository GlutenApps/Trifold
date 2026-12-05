import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type ElectronApplication } from '@playwright/test';

/**
 * Called when a smoke test fails, before the app is closed: copies the app's own logs (the
 * Library's `logs/` and userData's `logs/`) into the test's output folder, which CI uploads with
 * the trace. The temp folders are deleted afterwards, so without this a CI failure has no record
 * of what the main process was doing. Given the running apps, it also keeps a picture and the
 * text of every window: the trace of an Electron test holds no snapshot of the page, so without
 * them a step that waited for something says only what it waited for.
 */
export async function keepLogs(
  roots: Record<string, string>,
  apps: Record<string, ElectronApplication | null | undefined> = {},
): Promise<void> {
  for (const [name, app] of Object.entries(apps)) {
    const windows = app ? app.windows() : [];
    for (const [i, page] of windows.entries()) {
      const base = test.info().outputPath(`window-${name}-${i}`);
      await page.screenshot({ path: `${base}.png`, timeout: 5_000 }).catch(() => undefined);
      const text = await page.evaluate('document.body.innerText', undefined).catch(() => null);
      if (typeof text === 'string') await writeFile(`${base}.txt`, text).catch(() => undefined);
    }
  }
  for (const [name, root] of Object.entries(roots)) {
    await cp(join(root, 'logs'), test.info().outputPath(`logs-${name}`), {
      recursive: true,
    }).catch(() => undefined);
  }
}
