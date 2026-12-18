import { spawn, type ChildProcess } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { keepLogs } from './keepLogs';
import { chooseGameMaster } from './firstRun';
import { appDir, exe, launchEnv, launchTrifold, tempDir, removeTemp, firstWindow } from './launch';

/**
 * Startup and console recovery (ADR 0079) inside real Electron: a console that was hidden is
 * brought back by opening Trifold again; a console page that stops is reloaded once, and one
 * that stops again straight away is replaced by a page that says so, with each step in the log.
 */

/** The console window as main sees it. */
function consoleState(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('Trifold'));
    return win
      ? {
          visible: win.isVisible(),
          crashed: win.webContents.isCrashed(),
          url: win.webContents.getURL(),
        }
      : null;
  });
}

/** Whether the console's reloaded page is up and has drawn the Library. */
function consoleDrawn(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!wc || wc.isCrashed() || wc.isLoading()) return false;
    return wc
      .executeJavaScript(`!!document.querySelector('[data-testid="library"]')`)
      .catch(() => false) as Promise<boolean>;
  });
}

function crashConsole(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
  });
}

async function libraryLog(library: string): Promise<string> {
  const dir = join(library, 'logs');
  const files = await readdir(dir).catch(() => [] as string[]);
  const texts = await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8')));
  return texts.join('\n');
}

test('a hidden console comes back on a second launch, and a stopped console page recovers or explains', async () => {
  const userData = await tempDir('trifold-userdata-');
  const library = await tempDir('trifold-library-');
  const app = await launchTrifold(userData, library);
  /** The second copy, killed in `finally` if it never quit (audit smoke#3). */
  let second: ChildProcess | null = null;

  try {
    const page = await firstWindow(app);
    await chooseGameMaster(page);
    // Every launch starts on Library › Campaigns (ADR 0079).
    await expect(page.getByRole('button', { name: 'Create campaign' })).toBeVisible();

    // A console that is not on screen (as when its page never painted) is shown again when
    // Trifold is opened a second time: the second copy hands over and quits.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
    expect((await consoleState(app))?.visible).toBe(false);
    second = spawn(
      exe ?? (createRequire(__filename)('electron') as unknown as string),
      exe ? [] : [appDir],
      { env: launchEnv(userData, library), stdio: 'ignore' },
    );
    const started = second;
    const secondExit = await new Promise<number | null>((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error('the second copy did not hand over and quit within 30 s')),
        30_000,
      );
      started.on('exit', (code) => {
        clearTimeout(timer);
        done(code);
      });
    });
    expect(secondExit).toBe(0);
    await expect.poll(async () => (await consoleState(app))?.visible).toBe(true);

    // The page stops: main reloads it once and the console comes back.
    await crashConsole(app);
    // The reason is the OS's: a forced crash reads "crashed" on Windows and "killed" on macOS.
    await expect.poll(() => libraryLog(library)).toContain('console page stopped (');
    await expect.poll(() => consoleDrawn(app), { timeout: 20_000 }).toBe(true);

    // It stops again within the minute: no second reload, the window says what happened.
    await crashConsole(app);
    await expect
      .poll(async () => (await consoleState(app))?.url, { timeout: 20_000 })
      .toMatch(/^data:text\/html/);
    expect((await consoleState(app))?.visible).toBe(true);
  } catch (err) {
    await keepLogs({ library, userData }, { app });
    throw err;
  } finally {
    if (second && second.exitCode === null) second.kill();
    await app.close().catch(() => undefined);
    await removeTemp(userData, library);
  }
});
