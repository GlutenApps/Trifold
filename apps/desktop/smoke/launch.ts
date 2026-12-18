import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  test,
  type Locator,
  type Page,
} from '@playwright/test';

// Editors and extension hosts export ELECTRON_RUN_AS_NODE=1, which would make electron.exe run
// as plain Node and reject Chromium switches. Never pass it through to the app under test.
const { ELECTRON_RUN_AS_NODE: _dropped, ...env } = process.env;

// TRIFOLD_SMOKE_EXE points at a packaged build (dist/win-unpacked/Trifold.exe, or on macOS
// dist/mac*/Trifold.app/Contents/MacOS/Trifold) to run the same specs against the installer's
// app instead of out/.
export const exe = process.env['TRIFOLD_SMOKE_EXE'];

/** The app's folder (apps/desktop), which Electron is given when no packaged build is named. */
export const appDir = resolve(__dirname, '..');

/** A new empty folder in the OS temp folder, its name starting with `prefix`. */
export function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/**
 * Deletes a spec's temp folders and files once its apps have closed. Windows can hold a handle on
 * a file for a moment after the process that had it quits (EBUSY), so each removal retries; one
 * that still fails is reported and left, rather than hiding the test's own result.
 */
export async function removeTemp(...paths: string[]): Promise<void> {
  for (const path of paths) {
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
      (err: unknown) => console.warn(`could not remove ${path}:`, err),
    );
  }
}

/**
 * For a spec that needs a private LAN address, given the text that says there is none: skips it
 * on a machine without one, but fails on CI, where a missing address means a broken runner or a
 * regression, not a test that may quietly pass.
 */
export async function requireLan(noLan: Locator): Promise<void> {
  if (!(await noLan.isVisible())) return;
  if (process.env['CI']) throw new Error('no private LAN address on CI: the LAN specs must run');
  test.skip(true, 'this machine has no private LAN address');
}

/**
 * Where `target` is once its layout has settled (a banner closing moves the map): its box, read
 * every 50 ms until two reads agree, for at most a second.
 */
export async function settledBox(
  target: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  // A target that never shows fails here, by name, not at the test's whole time limit.
  let box = (await target.boundingBox({ timeout: 15_000 }))!;
  for (let i = 0; i < 20; i++) {
    await target.page().waitForTimeout(50);
    const next = (await target.boundingBox())!;
    if (next.x === box.x && next.y === box.y && next.width === box.width) return next;
    box = next;
  }
  return box;
}

/**
 * The environment the app under test starts with: the shell's, without ELECTRON_RUN_AS_NODE, plus
 * its own user data and Library folders and no splash. `extra` adds a spec's own variables.
 */
export function launchEnv(
  userData: string,
  library: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const base = Object.fromEntries(
    Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  return {
    ...base,
    TRIFOLD_USER_DATA: userData,
    TRIFOLD_NO_SPLASH: '1',
    TRIFOLD_LIBRARY: library,
    ...extra,
  };
}

/** Starts Trifold (out/, or the packaged build) on the given user data and Library folders. */
export function launchTrifold(
  userData: string,
  library: string,
  extra: Record<string, string> = {},
): Promise<ElectronApplication> {
  return electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [appDir] }),
    env: launchEnv(userData, library, extra),
  });
}

/**
 * Closes the app in a test's cleanup, and kills it if it has not quit within 15 s: a close left
 * hanging (windows of the test's own still open after a failure) would hold the worker until
 * Playwright gives up on it, and keep the temp folders open.
 */
export async function closeApp(app: ElectronApplication | undefined): Promise<void> {
  if (!app) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const closed = await Promise.race([
    app.close().then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((done) => {
      timer = setTimeout(() => done(false), 15_000);
    }),
  ]);
  clearTimeout(timer);
  if (!closed) app.process().kill();
}

/**
 * The window of an app just launched. A cold start (a fresh CI runner reading the binaries for
 * the first time, a spec run alone, two apps in one spec) has taken over Playwright's default
 * 30 s on Windows, so every spec waits as long as the first one did.
 */
export function firstWindow(app: ElectronApplication): Promise<Page> {
  return app.firstWindow({ timeout: 90_000 });
}

/**
 * Collects what the page logs to its console as errors from now on. A spec ends its session with
 * `expect(errors).toEqual([])`.
 */
export function collectRendererErrors(
  from: Page | ElectronApplication,
  into: string[] = [],
): string[] {
  const watch = (page: Page) =>
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      // Where it came from too: a failed load names only its status otherwise.
      const source = msg.location().url;
      into.push(`${where(page)}: ${msg.text()}${source ? ` (${source})` : ''}`);
    });
  if ('windows' in from) {
    // Every window the app opens, the TV and the test's phone windows too (audit smoke#9).
    for (const page of from.windows()) watch(page);
    from.on('window', watch);
  } else {
    watch(from);
  }
  return into;
}

/** A window's page, for an error's line: its route (#/console, #/player) or its path. */
function where(page: Page): string {
  try {
    const url = new URL(page.url());
    return url.hash || url.pathname;
  } catch {
    return page.url();
  }
}

/**
 * Opens a dock tool: a section in a wide dock, a flyout on a narrow (CI) screen. Just after a
 * campaign opens, its saved layout can still replace the one a first click changed, so the click
 * is repeated until `marker` (something inside the tool) is on screen.
 */
export async function openTool(page: Page, tool: string, marker: Locator): Promise<void> {
  const button = page
    .getByTestId('dock')
    .getByRole('button', { name: `${tool} tool`, exact: true });
  await expect(async () => {
    if (!(await marker.isVisible())) await button.click();
    await expect(marker).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/**
 * Opens one of the Campaign tab's sub-tabs by the start of its label ("Notes" for "Notes (3)").
 * On a narrow (CI) screen the row folds its last tabs into More (ADR 0042), where a tab is a
 * menu item.
 */
export async function openCampaignTab(page: Page, label: string): Promise<void> {
  const name = new RegExp(`^${label}`);
  const bar = page
    .locator('.subtabbar')
    .filter({ has: page.getByRole('tablist', { name: 'Campaign view' }) });
  const tab = bar.getByRole('tab', { name });
  await expect(async () => {
    if (await tab.isVisible()) await tab.click();
    else {
      const item = bar.getByRole('menuitem', { name });
      if (!(await item.isVisible())) await bar.getByRole('button', { name: /^More: / }).click();
      await item.click({ timeout: 1_000 });
    }
    await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}
