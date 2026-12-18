import { expect, test, type Page } from '@playwright/test';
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
 * The tray (ADR 0023) inside real Electron: choose a timer and a counter for it in place of
 * Music, use them from the tray, check that four sections and Dice fit a window narrower than the
 * CI runners' screens, and find the same tray after a restart.
 */

// Page-side callbacks in `evaluate` run in the renderer; this spec reads only the window's width.
declare const window: { innerWidth: number };

/** The strip's sections in order, by their data-strip names. */
const sections = (page: Page) =>
  page
    .getByTestId('live-strip')
    .locator('[data-strip]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-strip')));

test('the tray takes a timer and a counter, fits a narrow window and comes back after a restart', async () => {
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
    await page.getByLabel('New campaign name').fill('Tray Campaign');
    // Player Character Content (ADR 0086): the default is picked.
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Campaign', exact: true })).toBeVisible();

    // A timer and a counter to put on the tray.
    await openTool(page, 'Timers', page.getByRole('button', { name: 'New timer', exact: true }));
    await page.getByRole('button', { name: 'New timer', exact: true }).click();
    const timerForm = page.getByRole('form', { name: 'Create timer' });
    await timerForm.getByLabel('Name', { exact: true }).fill('Guards return');
    await timerForm.getByLabel('Duration', { exact: true }).fill('5m');
    await timerForm.getByRole('button', { name: 'Create timer' }).click();
    await expect(page.getByRole('listitem', { name: 'Guards return' })).toBeVisible();

    await openTool(
      page,
      'Counters',
      page.getByRole('button', { name: 'New counter', exact: true }),
    );
    await page.getByRole('button', { name: 'New counter', exact: true }).click();
    const counterForm = page.getByRole('form', { name: 'Create counter' });
    await counterForm.getByLabel('Name').fill('Legendary resistance');
    await counterForm.getByLabel('Initial').fill('3');
    await counterForm.getByRole('button', { name: 'Create counter' }).click();
    await expect(page.getByRole('listitem', { name: 'Legendary resistance' })).toBeVisible();

    const strip = page.getByTestId('live-strip');
    expect(await sections(page)).toEqual(['tv', 'music', 'combat', 'choose', 'dice']);

    // Choose: the timer fills the fourth place, so the counter waits until Music comes off.
    await strip.getByRole('button', { name: 'Choose what the tray shows' }).click();
    const chooser = page.getByRole('dialog', { name: 'Tray' });
    await chooser.getByRole('checkbox', { name: 'Guards return' }).check();
    await expect(chooser.getByTestId('tray-count')).toContainText('4 of 4');
    await expect(chooser.getByRole('checkbox', { name: 'Legendary resistance' })).toBeDisabled();
    await chooser.getByRole('checkbox', { name: 'Music' }).uncheck();
    await chooser.getByRole('checkbox', { name: 'Legendary resistance' }).check();
    await page.keyboard.press('Escape');
    await expect(chooser).toBeHidden();
    expect(await sections(page)).toEqual(['tv', 'combat', 'counter', 'timer', 'choose', 'dice']);

    // Use them from the tray.
    await strip.getByRole('button', { name: 'Start Guards return (tray)' }).click();
    await expect(strip.getByRole('button', { name: 'Pause Guards return (tray)' })).toBeVisible();
    await strip.getByRole('button', { name: 'Take 1 from Legendary resistance (tray)' }).click();
    await expect(strip.locator('[data-strip="counter"] .tray-value')).toHaveText('2');
    await expect(
      page
        .getByRole('listitem', { name: 'Legendary resistance' })
        .getByRole('button', { name: /^Legendary resistance: 2/ }),
    ).toBeVisible();

    // In a narrow window the chosen sections shrink and are cut off before the chooser or Dice
    // move: those two always sit fully inside the window, at 1100 px and at the smallest window.
    for (const asked of [1100, 600]) {
      await app.evaluate(({ BrowserWindow }, w) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        if (win.isMaximized()) win.unmaximize();
        win.setSize(w, 760);
      }, asked);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBeLessThanOrEqual(Math.max(asked, 900));
      // The tray lays itself out again after the window has resized, so measure until it
      // settles: the window can report its new width a frame before the sections move.
      let report = '';
      const outsideNow = async () => {
        const width = await page.evaluate(() => window.innerWidth);
        const boxes = strip.locator('[data-strip]');
        const seen: string[] = [];
        const outside: string[] = [];
        for (let i = 0; i < (await boxes.count()); i++) {
          const name = (await boxes.nth(i).getAttribute('data-strip')) ?? '?';
          const box = await boxes.nth(i).boundingBox();
          seen.push(box ? `${name} ${Math.round(box.x)}+${Math.round(box.width)}` : `${name} none`);
          const fixed = name === 'choose' || name === 'dice';
          // The fixed pair must be whole; a chosen section must at least start on screen.
          if (!box || (fixed ? box.x + box.width > width + 0.5 : box.x >= width))
            outside.push(name);
        }
        report = `window ${width} px: ${seen.join(', ')}`;
        return outside;
      };
      await expect
        .poll(outsideNow)
        .toEqual([])
        .catch((err: Error) => {
          throw new Error(`tray sections outside the ${report}\n${err.message}`);
        });
      await expect(strip.getByRole('button', { name: 'Dice', exact: true })).toBeVisible();
      await expect(strip.getByRole('button', { name: 'Choose what the tray shows' })).toBeVisible();
    }

    expect(rendererErrors).toEqual([]);
    await app.close();

    // The tray is part of the campaign's console and comes back as it was when the campaign is
    // opened again (a restart starts on Library › Campaigns, ADR 0079).
    app = await launch(userData, library);
    collectRendererErrors(app, rendererErrors);
    page = await firstWindow(app);
    await reopenCampaign(page, 'Tray Campaign');
    await expect
      .poll(() => sections(page))
      .toEqual(['tv', 'combat', 'counter', 'timer', 'choose', 'dice']);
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
