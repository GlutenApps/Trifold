import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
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
 * Counters (ADR 0019) inside real Electron: make two counters in the dock tool, change them,
 * hit a bound, put one on the TV, quit, and find the same values after a restart on the same
 * Library.
 */

const openCounters = (page: Page) =>
  openTool(page, 'Counters', page.getByRole('button', { name: 'New counter', exact: true }));

async function newCounter(page: Page, name: string, fields: Record<string, string>) {
  await page.getByRole('button', { name: 'New counter', exact: true }).click();
  const form = page.getByRole('form', { name: 'Create counter' });
  await form.getByLabel('Name').fill(name);
  for (const [label, value] of Object.entries(fields)) await form.getByLabel(label).fill(value);
  await form.getByRole('button', { name: 'Create counter' }).click();
  await expect(page.getByRole('listitem', { name })).toBeVisible();
}

test('counters are made, changed, held at their bounds, shown on the TV and kept through a restart', async () => {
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
    await page.getByLabel('New campaign name').fill('Counter Campaign');
    // Player Character Content (ADR 0086): the default is picked.
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Campaign', exact: true })).toBeVisible();

    await openCounters(page);
    await newCounter(page, 'Ritual rounds', { Initial: '5', Minimum: '0', Maximum: '5' });
    await newCounter(page, 'Torches', { Initial: '2', 'Alternate step': '5' });

    const ritual = page.getByRole('listitem', { name: 'Ritual rounds' });
    // At its maximum from the start: one more is held there and marked.
    await ritual.getByRole('button', { name: 'Add 1 to Ritual rounds' }).click();
    await expect(ritual).toHaveClass(/at-max/);
    await ritual.getByRole('button', { name: 'Take 1 from Ritual rounds' }).click();
    await ritual.getByRole('button', { name: 'Take 1 from Ritual rounds' }).click();
    await expect(ritual.getByRole('button', { name: /^Ritual rounds: 3/ })).toBeVisible();

    const torches = page.getByRole('listitem', { name: 'Torches' });
    await torches.getByRole('button', { name: 'Add 5 to Torches' }).click();
    // The arrow keys change a focused counter.
    await torches.getByRole('button', { name: /^Torches: 7/ }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(torches.getByRole('button', { name: /^Torches: 8/ })).toBeVisible();

    // The TV: open it, lift the blackout with a title card from Scenes, then put a counter on.
    await tvOnPrimary(page);
    const playerPromise = app.waitForEvent('window');
    await page.getByTestId('live-strip').getByRole('button', { name: 'Go live (tray)' }).click();
    const player = await playerPromise;
    await expect(player.getByTestId('player-blackout')).toBeVisible();
    await openTool(page, 'Scenes', page.getByLabel('New scene title'));
    await page.getByLabel('New scene title').fill('Ritual chamber');
    await page.getByRole('button', { name: 'New title card' }).click();
    await page.getByTestId('scene-row').press('Enter');
    await expect(player.getByRole('heading', { name: 'Ritual chamber' })).toBeVisible();
    await openCounters(page);
    await ritual.getByRole('button', { name: 'Show Ritual rounds on the TV' }).click();
    const onTv = player.getByTestId('tv-counters');
    await expect(onTv).toContainText('Ritual rounds');
    await expect(onTv).toContainText('3 / 5');
    await ritual.getByRole('button', { name: 'Take 1 from Ritual rounds' }).click();
    await expect(onTv).toContainText('2 / 5');

    expect(rendererErrors).toEqual([]);
    // Quitting writes the values still waiting for the DM to stop clicking.
    await app.close();

    const dir = join(library, 'campaigns', 'counter-campaign', 'counters');
    const onDisk = await Promise.all(
      (await readdir(dir)).map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))),
    );
    expect(
      onDisk
        .sort((a, b) => a.order - b.order)
        .map((c) => [
          c.name,
          c.value,
          c.min ?? null,
          c.max ?? null,
          c.altStep ?? null,
          !!c.showOnTv,
        ]),
    ).toEqual([
      ['Ritual rounds', 2, 0, 5, null, true],
      ['Torches', 8, null, null, 5, false],
    ]);

    // Two pictures nothing uses, written two days ago: one named as Trifold names its files, which
    // opening the campaign removes (ADR 0100), and one the GM put there by hand, which stays.
    const images = join(library, 'campaigns', 'counter-campaign', 'images');
    await mkdir(images, { recursive: true });
    const unused = join(images, '01JF0000000000000000000001.png');
    const handout = join(images, 'handout.png');
    const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    for (const file of [unused, handout]) {
      await writeFile(file, new Uint8Array(8));
      await utimes(file, twoDaysAgo, twoDaysAgo);
    }

    // The restarted app starts on Library › Campaigns (ADR 0079); opening the campaign again
    // finds the counters as they were.
    app = await launch(userData, library);
    collectRendererErrors(app, rendererErrors);
    page = await firstWindow(app);
    await reopenCampaign(page, 'Counter Campaign');
    await expect.poll(async () => (await readdir(images)).sort()).toEqual(['handout.png']);
    await openCounters(page);
    await expect(
      page.getByRole('listitem', { name: 'Ritual rounds' }).getByRole('button', {
        name: /^Ritual rounds: 2/,
      }),
    ).toBeVisible();
    // Still on the TV: its toggle is pressed, and row actions are on screen without a hover.
    await expect(
      page
        .getByRole('listitem', { name: 'Ritual rounds' })
        .getByRole('button', { name: 'Take Ritual rounds off the TV' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const back = page.getByRole('listitem', { name: 'Torches' });
    await expect(back.getByRole('button', { name: /^Torches: 8/ })).toBeVisible();
    await back.getByRole('button', { name: 'Reset Torches to 2' }).click();
    await expect(back.getByRole('button', { name: /^Torches: 2/ })).toBeVisible();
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
