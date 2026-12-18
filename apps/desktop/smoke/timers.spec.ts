import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { tvOnPrimary } from './tv';
import { keepLogs } from './keepLogs';
import { chooseGameMaster, reopenCampaign } from './firstRun';
import {
  collectRendererErrors,
  launchTrifold as launch,
  openTool,
  tempDir,
  removeTemp,
  firstWindow,
} from './launch';

/**
 * Timers (ADR 0021) inside real Electron: two timers run at once, one is on the TV and the
 * player window counts it down and alerts at zero on its own clock, and after a restart the
 * definitions are back with every run reset.
 */

const openTimers = (page: Page) =>
  openTool(page, 'Timers', page.getByRole('button', { name: 'New timer', exact: true }));

async function newTimer(page: Page, name: string, duration: string) {
  await page.getByRole('button', { name: 'New timer', exact: true }).click();
  const form = page.getByRole('form', { name: 'Create timer' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Duration', { exact: true }).fill(duration);
  await form.getByRole('button', { name: 'Create timer' }).click();
  await expect(page.getByRole('listitem', { name })).toBeVisible();
}

test('timers run side by side, count down on the TV, and come back idle after a restart', async () => {
  // Two launches and long waits: more than the one-launch default (audit smoke#1).
  test.slow();
  const userData = await tempDir('trifold-userdata-');
  const library = await tempDir('trifold-library-');
  let app = await launch(userData, library);
  // Every window's console errors, from the first launch on (audit smoke#9).
  const rendererErrors = collectRendererErrors(app);

  try {
    let page = await firstWindow(app);
    await chooseGameMaster(page);
    await page
      .getByRole('navigation', { name: 'Library' })
      .getByRole('button', { name: 'Campaigns', exact: true })
      .click();
    await page.getByRole('button', { name: 'Create campaign' }).click();
    await page.getByRole('radio', { name: 'Blank campaign' }).check();
    await page.getByLabel('New campaign name').fill('Timer Campaign');
    // Player Character Content (ADR 0086): the default is picked.
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Campaign', exact: true })).toBeVisible();

    await openTimers(page);
    await newTimer(page, 'Decide', '3');
    await newTimer(page, 'Guards return', '1m');

    // The TV: open it and lift the blackout with a title card from Scenes.
    await tvOnPrimary(page);
    const playerPromise = app.waitForEvent('window');
    await page.getByTestId('live-strip').getByRole('button', { name: 'Go live (tray)' }).click();
    const player = await playerPromise;
    await openTool(page, 'Scenes', page.getByLabel('New scene title'));
    await page.getByLabel('New scene title').fill('The bridge');
    await page.getByRole('button', { name: 'New title card' }).click();
    await page.getByTestId('scene-row').press('Enter');
    await expect(player.getByRole('heading', { name: 'The bridge' })).toBeVisible();

    await openTimers(page);
    const decide = page.getByRole('listitem', { name: 'Decide' });
    const guards = page.getByRole('listitem', { name: 'Guards return' });
    await decide.getByRole('button', { name: 'Show Decide on the TV' }).click();
    const onTv = player.getByTestId('tv-timer');
    await expect(onTv).toContainText('Decide');
    await expect(onTv).toContainText('0:03');

    // Both run at once.
    await guards.getByRole('button', { name: 'Start Guards return' }).click();
    await decide.getByRole('button', { name: 'Start Decide' }).click();
    await expect(guards).toHaveClass(/status-running/);
    await expect(decide).toHaveClass(/status-done/, { timeout: 6_000 });
    await expect(decide.getByRole('status')).toHaveText('Time’s up');
    await expect(onTv).toHaveClass(/status-done/);
    await expect(onTv).toContainText('0:00');
    // The other timer kept its own time: some seconds in, not reset by the first one ending.
    // A range, not 0:5x, so a slow runner has room (audit smoke#7).
    const left = (await guards.getByTestId('timer-clock').textContent()) ?? '';
    const [mins, secs] = left.split(':').map(Number);
    expect(mins! * 60 + secs!).toBeGreaterThanOrEqual(30);
    expect(mins! * 60 + secs!).toBeLessThan(60);
    await expect(guards).toHaveClass(/status-running/);

    expect(rendererErrors).toEqual([]);
    await app.close();

    // Only the definitions are on disk.
    const dir = join(library, 'campaigns', 'timer-campaign', 'timers');
    const onDisk = await Promise.all(
      (await readdir(dir))
        .filter((f) => f.endsWith('.json'))
        .map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))),
    );
    expect(
      onDisk
        .sort((a, b) => a.order - b.order)
        .map((t) => [t.name, t.durationSec, t.chime, !!t.showOnTv]),
    ).toEqual([
      ['Decide', 3, true, true],
      ['Guards return', 60, true, false],
    ]);
    expect(JSON.stringify(onDisk)).not.toMatch(/endsAt|status|leftMs/);

    // After a restart (on Library › Campaigns, ADR 0079) every timer is idle at its full time.
    app = await launch(userData, library);
    collectRendererErrors(app, rendererErrors);
    page = await firstWindow(app);
    await reopenCampaign(page, 'Timer Campaign');
    await openTimers(page);
    const back = page.getByRole('listitem', { name: 'Guards return' });
    await expect(back).toHaveClass(/status-idle/);
    await expect(back.getByTestId('timer-clock')).toHaveText('1:00');
    await expect(
      page.getByRole('listitem', { name: 'Decide' }).getByTestId('timer-clock'),
    ).toHaveText('0:03');
    // The relaunch's windows too.
    expect(rendererErrors).toEqual([]);
  } catch (err) {
    await keepLogs({ library, userData }, { app });
    throw err;
  } finally {
    await app.close();
    await removeTemp(userData, library);
  }
});
