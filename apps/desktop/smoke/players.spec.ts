import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keepLogs } from './keepLogs';
import { expect, test, type ElectronApplication, type Locator } from '@playwright/test';
import { chooseGameMaster } from './firstRun';
import {
  closeApp,
  collectRendererErrors,
  launchTrifold,
  openCampaignTab,
  openTool,
  removeTemp,
  requireLan,
  settledBox,
  tempDir,
  firstWindow,
} from './launch';

/**
 * The player connector (ADR 0043, docs/PLAYER-CONNECTOR.md) inside real Electron: the
 * sample campaign with Brannoc flagged and a map carrying fog, a hidden Gorm Tallow and a lurker
 * under fog; Let players join on a test port; a browser window on the LAN address claims Brannoc,
 * sees the fogged map and his numbers, reconnects after a reload, is released by the DM and sees
 * the table stop. No WebSocket frame ever names what is hidden or fogged.
 */

const PORT = 18130;

/** A one-pixel PNG, for a character's picture. */
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const launch = (userData: string, library: string) =>
  launchTrifold(userData, library, { TRIFOLD_TABLE_PORT: String(PORT) });

/** The sample campaign's folder once the first run has written its party and scenes. */
async function sampleDir(library: string): Promise<string> {
  let found: string | null = null;
  await expect(async () => {
    // The sample is whole only once the Library says it was added: its records are written
    // before its pictures, and closing the app in between leaves a campaign with no maps.
    const settings = JSON.parse(await readFile(join(library, 'library.json'), 'utf8')) as {
      sampleCampaign?: { added?: boolean };
    };
    expect(settings.sampleCampaign?.added).toBe(true);
    for (const slug of await readdir(join(library, 'campaigns'))) {
      const scenes = await readdir(join(library, 'campaigns', slug, 'scenes')).catch(() => []);
      if (scenes.length) found = join(library, 'campaigns', slug);
    }
    expect(found).not.toBeNull();
  }).toPass({ timeout: 30_000 });
  return found!;
}

/** A record file in one of the campaign's folders, found by its name or title (ids are ULIDs). */
async function fileNamed(
  dir: string,
  folder: string,
  name: string,
): Promise<{ file: string; id: string }> {
  for (const file of await readdir(join(dir, folder))) {
    const doc = JSON.parse(await readFile(join(dir, folder, file), 'utf8')) as {
      id: string;
      name?: string;
      title?: string;
    };
    if (doc.name === name || doc.title === name)
      return { file: join(dir, folder, file), id: doc.id };
  }
  throw new Error(`no ${folder} record named ${name}`);
}

async function editJson(file: string, edit: (doc: Record<string, unknown>) => void) {
  const doc = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  edit(doc);
  await writeFile(file, JSON.stringify(doc, null, 2));
}

test('players join on the LAN, claim a PC, see only what they may, and are released', async () => {
  // Two launches and long waits: more than the one-launch default (audit smoke#1).
  test.slow();
  const userData = await tempDir('trifold-userdata-');
  const library = await tempDir('trifold-library-');

  // One try covers both launches and the setup on disk between them (audit smoke#4).
  let app: ElectronApplication | undefined;
  try {
    // First run: the Library gets the sample campaign (ADR 0016). Then set the table up on disk.
    app = await launch(userData, library);
    await chooseGameMaster(await firstWindow(app));
    const dir = await sampleDir(library);
    await app.close();

    const brannoc = await fileNamed(dir, 'pcs', 'Brannoc Hale');
    const gorm = await fileNamed(dir, 'npcs', 'Gorm Tallow');
    const tobin = await fileNamed(dir, 'npcs', 'Tobin Marsh');
    // Hesper travels with Brannoc as his companion.
    const hesper = await fileNamed(dir, 'npcs', 'Hesper Quill');
    await editJson(hesper.file, (npc) => {
      npc['companionOf'] = brannoc.id;
    });
    const inn = await fileNamed(dir, 'scenes', 'The Wayside Lamp');
    // Brannoc is left as the sample has him: party members are claimable by default.
    await editJson(inn.file, (scene) => {
      const image = scene['image'] as { width: number; height: number };
      const grid = (scene['grid'] as { cellPx?: number } | undefined) ?? {};
      const cell = grid.cellPx ?? 70;
      const lastCol = Math.floor(image.width / cell) - 2;
      const base = { footprint: 1, nameMasked: false, dead: false };
      scene['tokens'] = [
        {
          ...base,
          id: 'tok-brannoc',
          kind: 'pc',
          ref: { kind: 'pc', pcId: brannoc.id, name: 'Brannoc Hale' },
          label: 'Brannoc Hale',
          x: 1,
          y: 1,
          role: 'ally',
          hidden: false,
        },
        {
          ...base,
          id: 'tok-gorm',
          kind: 'creature',
          ref: { kind: 'npc', npcId: gorm.id, name: 'Gorm Tallow' },
          label: 'Gorm Tallow',
          x: 2,
          y: 1,
          role: 'enemy',
          hidden: true,
        },
        {
          ...base,
          id: 'tok-tobin',
          kind: 'creature',
          ref: { kind: 'npc', npcId: tobin.id, name: 'Tobin Marsh' },
          label: 'Tobin Marsh',
          x: 2,
          y: 3,
          role: 'ally',
          hidden: false,
        },
        {
          ...base,
          id: 'tok-lurker',
          kind: 'creature',
          ref: { kind: 'custom', name: 'Lurker in the dark' },
          label: 'Lurker in the dark',
          x: lastCol,
          y: 1,
          role: 'enemy',
          hidden: false,
        },
      ];
      scene['fog'] = {
        enabled: true,
        shapes: [
          {
            id: 'fog-left',
            mode: 'reveal',
            kind: 'rect',
            x: 0,
            y: 0,
            // The first five columns: Brannoc, Tobin and a two-cell move fit; a four-cell move
            // from there lands under fog and still on the map.
            w: 5 * cell,
            h: image.height,
          },
        ],
      };
    });

    app = await launch(userData, library);
    // Every window's console errors: the console's, and the test's phone and tablet (smoke#9).
    const rendererErrors = collectRendererErrors(app);
    const page = await firstWindow(app);
    await page
      .getByRole('navigation', { name: 'Library' })
      .getByRole('button', { name: 'Campaigns', exact: true })
      .click();
    await page
      .locator('.campaign-card')
      .filter({ hasText: 'The Lantern at Greyford' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await expect(page.getByRole('tab', { name: 'VTT', exact: true })).toBeVisible();

    // Go live (ADR 0046) and set the map active: phones show what the TV shows. On one display
    // Automatic opens no TV window; phones see the table either way.
    await page.getByTestId('live-strip').getByRole('button', { name: 'Go live (tray)' }).click();
    const row = page.getByTestId('scene-row').filter({ hasText: 'The Wayside Lamp' });
    await openTool(page, 'Scenes', row);
    await row.click();
    await row.press('Enter');
    await expect(page.getByTestId('live-status')).toHaveText('Live: The Wayside Lamp');

    // Let players join, from the VTT tab's Player devices pop-up.
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page.getByRole('button', { name: 'Player devices', exact: true }).click();
    const pop = page.getByRole('dialog', { name: 'Player devices' });
    await pop.getByRole('button', { name: 'Let players join' }).click();
    const ipText = pop.locator('.join-ip').first();
    const noLan = pop.getByText(/No private network address/);
    await expect(ipText.or(noLan)).toBeVisible({ timeout: 15_000 });
    await requireLan(noLan);
    const url = (await ipText.textContent())!.trim();
    expect(url).toMatch(new RegExp(`^http://\\d+\\.\\d+\\.\\d+\\.\\d+:${PORT}$`));

    // A phone: a plain browser window on the LAN address.
    const frames: string[] = [];
    const phonePromise = app.waitForEvent('window');
    await app.evaluate(({ BrowserWindow }, target) => {
      const win = new BrowserWindow({ width: 390, height: 800, title: 'phone' });
      void win.loadURL(target);
    }, url);
    const phone = await phonePromise;
    phone.on('websocket', (ws) => {
      ws.on('framereceived', (f) => frames.push(String(f.payload)));
    });
    await expect(phone.getByRole('heading', { name: 'Pick your character' })).toBeVisible({
      timeout: 15_000,
    });
    await phone.getByLabel('This device’s name (optional)').fill('Smoke phone');
    await phone.getByRole('button', { name: /Brannoc Hale/ }).click();

    // The redesigned page (player UI handoff): on a phone in portrait, the character strip.
    const stats = phone.getByRole('button', { name: 'Brannoc Hale, open health' });
    await expect(stats).toBeVisible();
    // His companion came with him: she is in play in the Companions tool, with a Remove.
    const tools = phone.getByRole('navigation', { name: 'Character tools' });
    await tools.getByRole('button', { name: 'Companions' }).click();
    await expect(
      phone.getByRole('button', { name: 'Remove Hesper Quill from play' }),
    ).toBeVisible();
    await tools.getByRole('button', { name: 'Companions' }).click();
    // Brannoc and Tobin: Gorm is hidden and the lurker stands under fog.
    await expect(phone.getByTestId('pc-token')).toHaveCount(2);
    // The fogged map image the console drew arrives and loads.
    await expect
      .poll(
        () =>
          phone
            .locator('.pc-map-art')
            .evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth),
        {
          timeout: 15_000,
        },
      )
      .toBeGreaterThan(0);
    // Once it is on screen, the phone's "Loading map" pill is gone.
    await expect(phone.getByTestId('pc-map-loading')).toHaveCount(0);
    // The TV's scene title overlay shows on the phone too (ADR 0046).
    await expect(phone.getByTestId('pc-tv-title')).toHaveText('The Wayside Lamp');
    await expect(pop.getByText('Smoke phone')).toBeVisible();
    await expect(pop.getByText('Brannoc Hale')).toBeVisible();
    // (The strip closes the pop-up.) End live hides the table on phones and Go live brings it back (ADR 0046).
    const liveStrip = page.getByTestId('live-strip');
    await liveStrip.getByRole('button', { name: 'End live (tray)' }).click();
    await expect(phone.getByTestId('pc-waiting')).toHaveText('Waiting for the GM to go live.');
    await liveStrip.getByRole('button', { name: 'Go live (tray)' }).click();
    await expect(phone.locator('.pc-map-art')).toBeVisible({ timeout: 15_000 });

    // A reload reconnects with the stored token, straight to Brannoc.
    await phone.reload();
    await expect(stats).toBeVisible({ timeout: 15_000 });
    await expect(phone.getByTestId('pc-token')).toHaveCount(2);

    // Nothing hidden or fogged has reached the phone. (Checked before the fight, which may
    // reveal its own creatures.)
    const wire = frames.join('\n');
    expect(wire).toContain('Brannoc Hale');
    expect(wire).not.toContain('Gorm');
    expect(wire).not.toContain('Lurker');
    expect(wire).not.toContain('tok-lurker');
    expect(wire).not.toContain('tok-gorm');

    // Every kind of screen reaches the phone: a title card on the TV shows there too.
    const titleRow = page.getByTestId('scene-row').filter({ hasText: 'The Lantern at Greyford' });
    await titleRow.click();
    await titleRow.press('Enter');
    await expect(phone.getByTestId('pc-title')).toContainText('The Lantern at Greyford');
    const innRow = page.getByTestId('scene-row').filter({ hasText: 'The Wayside Lamp' });
    await innRow.click();
    await innRow.press('Enter');
    await expect(phone.getByTestId('pc-token')).toHaveCount(2);

    // Conditions work outside a fight too (ADR 0049): kept on the card till the next fight.
    await tools.getByRole('button', { name: 'Conditions' }).click();
    const blinded = phone.getByRole('button', { name: 'Blinded', exact: true });
    await blinded.click();
    await expect(blinded).toHaveAttribute('aria-pressed', 'true');
    await expect(phone.getByTestId('pc-conditions-where')).toContainText('between fights');
    await blinded.click();
    await expect(blinded).toHaveAttribute('aria-pressed', 'false');
    // Close the sheet, so the initiative box below it takes the taps.
    await tools.getByRole('button', { name: /Conditions/ }).click();
    await expect(phone.getByRole('dialog', { name: 'Conditions' })).toHaveCount(0);

    // The character's name and picture from the phone (ADR 0102): Edit on Health, then Save.
    // Both land on the PC card, the picture under the campaign's tokens/, and the GM is told.
    await tools.getByRole('button', { name: 'Health' }).click();
    await phone.getByRole('button', { name: 'Edit Brannoc Hale’s name and picture' }).click();
    await phone.getByRole('textbox', { name: 'Name' }).fill('Brannoc the Bold');
    await phone.getByLabel(/^(Add a picture|Change picture)$/).setInputFiles({
      name: 'brannoc.png',
      mimeType: 'image/png',
      buffer: Buffer.from(ONE_PIXEL_PNG, 'base64'),
    });
    // Fitted on the phone and shown before it goes.
    await expect(phone.locator('.pc-edit img')).toHaveAttribute('src', /^data:image\/png;base64,/);
    await phone.getByRole('button', { name: 'Save' }).click();
    // Saving until the table shows both back, then Saved.
    await expect(phone.getByTestId('pc-edit-status')).toHaveText('Saved.', { timeout: 15_000 });
    await expect(phone.getByRole('button', { name: 'Brannoc the Bold, open health' })).toBeVisible({
      timeout: 10_000,
    });
    const brannocCard = async () => {
      for (const f of await readdir(join(dir, 'pcs'))) {
        const pc = JSON.parse(await readFile(join(dir, 'pcs', f), 'utf8'));
        if (pc.id === 'pc-brannoc' || /^Brannoc/.test(pc.name))
          return pc as { name: string; portrait?: string };
      }
      return null;
    };
    await expect
      .poll(async () => (await brannocCard())?.portrait, { timeout: 10_000 })
      .toMatch(/^tokens\/[0-9A-Z]{26}\.png$/);
    expect((await brannocCard())?.name).toBe('Brannoc the Bold');
    await page.getByRole('button', { name: 'Player devices', exact: true }).click();
    const told = pop.getByTestId('sheet-notice');
    await expect(told).toContainText('Name Brannoc Hale → Brannoc the Bold', { timeout: 10_000 });
    await expect(told).toContainText('New picture');
    await told.getByRole('button', { name: /^Got it/ }).click();
    await expect(told).toHaveCount(0);
    // Named back, for the rest of the run.
    await phone.getByRole('button', { name: 'Edit Brannoc the Bold’s name and picture' }).click();
    await phone.getByRole('textbox', { name: 'Name' }).fill('Brannoc Hale');
    await phone.getByRole('button', { name: 'Save' }).click();
    await expect(stats).toBeVisible({ timeout: 10_000 });
    await expect(told).toContainText('Name Brannoc the Bold → Brannoc Hale', { timeout: 10_000 });
    await told.getByRole('button', { name: /^Got it/ }).click();
    await page.keyboard.press('Escape');
    await tools.getByRole('button', { name: 'Health' }).click();
    await expect(phone.getByRole('dialog', { name: 'Health' })).toHaveCount(0);

    // Messages (ADR 0103): the phone writes to the GM, the GM's dock counts it, and the GM's
    // answer comes back to the phone. No pop-up anywhere: a badge.
    await tools.getByRole('button', { name: 'Messages', exact: true }).click();
    const talk = phone.getByRole('dialog', { name: 'Messages' });
    await talk.getByText('Write to your GM').click();
    await talk.getByRole('textbox', { name: 'Message' }).fill('Is the bridge safe?');
    await talk.getByRole('button', { name: 'Send' }).click();
    await expect(talk.getByText('Is the bridge safe?')).toBeVisible({ timeout: 10_000 });
    const messagesTool = page
      .getByTestId('dock')
      .getByRole('button', { name: 'Messages tool', exact: true });
    await expect(messagesTool.getByLabel('1 unread')).toBeVisible({ timeout: 10_000 });
    await messagesTool.click();
    await page
      .getByRole('list', { name: 'Conversations' })
      .getByText('Brannoc Hale', { exact: true })
      .click();
    await expect(page.getByText('Is the bridge safe?')).toBeVisible();
    await expect(messagesTool.getByLabel('1 unread')).toHaveCount(0);
    const answer = page.getByRole('textbox', { name: 'Message' });
    await answer.fill('It creaks, but holds.');
    await answer.press('Enter');
    await expect(talk.getByText('It creaks, but holds.')).toBeVisible({ timeout: 10_000 });
    // A picture goes from the phone with no text; both sides fetch it by the message, and the
    // file is kept beside the conversations, never in images/ (which an export copies).
    await talk.locator('input[type="file"]').setInputFiles({
      name: 'bridge.png',
      mimeType: 'image/png',
      buffer: Buffer.from(ONE_PIXEL_PNG, 'base64'),
    });
    await expect(talk.getByRole('img', { name: 'Picture to send' })).toBeVisible();
    await talk.getByRole('button', { name: 'Send' }).click();
    const loaded = (img: Locator) =>
      expect.poll(
        () => img.evaluate((el) => (el as unknown as { naturalWidth: number }).naturalWidth),
        {
          timeout: 10_000,
        },
      );
    await loaded(talk.locator('.talk-pic img')).toBeGreaterThan(0);
    await loaded(page.getByRole('img', { name: 'Picture from Brannoc Hale' })).toBeGreaterThan(0);
    expect(await readdir(join(dir, 'messages', 'pictures'))).toEqual([
      expect.stringMatching(/^[0-9A-Z]{26}\.png$/),
    ]);
    // A roll in a conversation is made at the table and shown only there: both sides see the
    // same card, and it says where it was made.
    await talk.getByRole('button', { name: 'Roll dice' }).click();
    await talk.getByRole('textbox', { name: 'Dice to roll' }).fill('1d20+3');
    await talk.getByRole('button', { name: 'Roll', exact: true }).click();
    const phoneRoll = talk.locator('.talk-roll').last();
    await expect(phoneRoll).toContainText('Rolled at the table', { timeout: 10_000 });
    await expect(phoneRoll).toContainText('1d20+3');
    const rolledTotal = (await phoneRoll.locator('.talk-roll-total').textContent())!;
    const gmRoll = page.locator('.talk-thread .talk-roll').last();
    await expect(gmRoll).toContainText('1d20+3');
    await expect(gmRoll.locator('.talk-roll-total')).toHaveText(rolledTotal);
    // The GM shares a roll from the Dice pop-up: Messages asks where, and the roll goes there.
    await page.getByTestId('live-strip').getByRole('button', { name: 'Dice', exact: true }).click();
    const gmDice = page.getByRole('dialog', { name: 'Dice' });
    await gmDice.getByRole('textbox', { name: 'Dice expression' }).fill('2d4');
    await gmDice.getByRole('button', { name: 'Roll typed' }).click();
    await gmDice
      .getByTestId('latest-roll')
      .getByRole('button', { name: /^Share / })
      .click();
    await expect(gmDice).toHaveCount(0);
    await expect(page.getByText(/pick a conversation/)).toBeVisible();
    await page
      .getByRole('list', { name: 'Conversations' })
      .getByText('Brannoc Hale', { exact: true })
      .click();
    await page.locator('.talk-thread').getByRole('button', { name: 'Send', exact: true }).click();
    await expect(talk.locator('.talk-roll').last()).toContainText('2d4', { timeout: 10_000 });
    // The GM sends a note as a handout, a copy as it is now, and a compendium record: the phone
    // reads the handout open and the record when it is opened.
    const gmThread = page.locator('.talk-thread');
    await gmThread.getByRole('button', { name: 'Add a handout' }).click();
    const notePick = gmThread.getByRole('group', { name: 'Add a handout' });
    await notePick.getByRole('searchbox', { name: 'Find a note' }).fill('Hesper');
    await notePick.getByRole('button', { name: /Hesper.s letter/ }).click();
    await gmThread.getByRole('button', { name: 'Send', exact: true }).click();
    const handout = talk.locator('.talk-handout').last();
    await expect(handout).toContainText(/Hesper.s letter/, { timeout: 10_000 });
    await expect(handout).toContainText('Keep it lit. Keep it high.');
    await gmThread.getByRole('button', { name: 'Add a record' }).click();
    const recordPick = gmThread.getByRole('group', { name: 'Add a record' });
    await recordPick.getByRole('searchbox', { name: 'Search the compendium' }).fill('Bless');
    await recordPick
      .getByRole('list', { name: 'Records' })
      .getByRole('button', { name: /^Bless/ })
      .first()
      .click();
    await gmThread.getByRole('button', { name: 'Send', exact: true }).click();
    const card = talk.locator('.talk-record').last();
    await expect(card).toContainText('Bless', { timeout: 10_000 });
    await card.getByRole('button', { name: /Bless/ }).click();
    await expect(card).toContainText('Enchantment');
    // An item the GM gives is taken on the phone, to write down: the GM's card says who took it.
    await gmThread.getByRole('button', { name: 'Give an item' }).click();
    await gmThread.getByRole('searchbox', { name: 'Search for an item' }).fill('Rope');
    await gmThread.getByRole('button', { name: 'Give “Rope” by name' }).click();
    await gmThread.getByRole('button', { name: 'Send', exact: true }).click();
    const rope = talk.locator('.talk-item').last();
    await expect(rope).toContainText('Write it on your sheet.', { timeout: 10_000 });
    await rope.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(rope).toContainText('You took it', { timeout: 10_000 });
    await expect(gmThread.locator('.talk-item').last()).toContainText('Taken by Brannoc Hale');
    // The conversation is kept in the campaign's messages/ folder. A read mark may still be
    // landing (its temp file beside it), so count the finished files.
    await expect
      .poll(async () => (await readdir(join(dir, 'messages'))).filter((n) => n.endsWith('.json')))
      .toHaveLength(1);
    await messagesTool.click();
    await tools.getByRole('button', { name: /Messages/ }).click();
    await expect(talk).toHaveCount(0);

    // The fight asks for Brannoc's initiative and the phone answers it once. He joins
    // the linked encounter because his token stands on the map (ADR 0044).
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page.getByRole('button', { name: 'Start linked encounter' }).click();
    const initiative = phone.getByRole('textbox', { name: 'Initiative' });
    await expect(initiative).toBeVisible({ timeout: 15_000 });
    await initiative.fill('15');
    await phone.getByRole('button', { name: 'Submit' }).click();
    await expect(initiative).toBeHidden();
    // Phones show the TV's overlays (ADR 0046): the initiative strip, with Brannoc in it.
    await expect(
      phone.getByTestId('pc-tv-top').getByRole('list', { name: 'Initiative' }),
    ).toContainText('Brannoc', { timeout: 15_000 });

    // Damage and a condition from the phone land in the tracker.
    await tools.getByRole('button', { name: 'Health' }).click();
    await expect(phone.getByLabel('Amount', { exact: true })).toHaveValue('5');
    await phone.getByRole('button', { name: 'Damage' }).click();
    await expect(stats).toContainText('26');
    await tools.getByRole('button', { name: 'Conditions' }).click();
    await phone.getByRole('button', { name: 'Prone', exact: true }).click();
    await expect(phone.getByRole('button', { name: 'Prone', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(tools.getByRole('button', { name: /Conditions/ })).toContainText('1');
    // Close the sheet so the map takes the next taps.
    await tools.getByRole('button', { name: /Conditions/ }).click();

    // Switch character, then Undo within the few seconds.
    await phone.getByRole('button', { name: 'Switch character' }).click();
    await expect(phone.getByText(/Released Brannoc Hale/)).toBeVisible();
    await phone.getByRole('button', { name: 'Undo' }).click();
    await expect(stats).toBeVisible();

    // The phone drags Brannoc two cells right, into the revealed half.
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    const consoleBrannoc = page
      .getByTestId('console-token')
      .filter({ has: page.locator('[title="Brannoc Hale"]') });
    const consoleLeft = () =>
      consoleBrannoc.evaluate((el) => (el as unknown as { style: { left: string } }).style.left);
    const before = await consoleLeft();
    const phoneBrannoc = phone.locator('[data-token-id="tok-brannoc"]');
    const dragOnPhone = async (cells: number, release = true) => {
      await expect(phone.locator('.pc-banner')).toHaveCount(0);
      // Where Brannoc is once the phone's layout has settled.
      const box = await settledBox(phoneBrannoc);
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await phone.mouse.move(cx, cy);
      await phone.mouse.down();
      await phone.mouse.move(cx + (box.width * cells) / 2, cy, { steps: 4 });
      await phone.mouse.move(cx + box.width * cells, cy, { steps: 4 });
      if (release) await phone.mouse.up();
    };
    // Move's Measure: the same drag measures on this phone only, and moves nothing.
    await tools.getByRole('button', { name: 'Move' }).click();
    await phone.getByRole('button', { name: 'Measure', exact: true }).click();
    await dragOnPhone(3);
    await expect(phone.getByTestId('pc-measure').getByTestId('ruler-label')).toHaveText(
      '3 squares · 15 ft',
    );
    await expect(phone.getByTestId('pc-measure-hint')).toContainText('Only you see this');
    await expect(consoleBrannoc).not.toHaveClass(/player-moving/);
    expect(await consoleLeft()).toBe(before);
    // Closing Move ends Measure and its ruler; Move is the default next time.
    await tools.getByRole('button', { name: 'Move' }).click();
    await expect(phone.getByTestId('pc-measure')).toHaveCount(0);

    await dragOnPhone(2);
    // A move waits for Done: it opened the Move tool, and the console has not moved Brannoc.
    const done = phone.getByRole('button', { name: 'Done', exact: true });
    await expect(done).toBeVisible();
    await expect(phone.getByTestId('ruler-label')).toHaveText('2 squares · 10 ft');
    // The DM's map shows the planned spot as a player's move in progress, not saved yet.
    await expect(consoleBrannoc).toHaveClass(/player-moving/);
    // Adjusting the plan keeps measuring from where the move began (no snap back).
    await dragOnPhone(1);
    await expect(phone.getByTestId('ruler-label')).toHaveText('3 squares · 15 ft');
    await dragOnPhone(-1);
    await expect(phone.getByTestId('ruler-label')).toHaveText('2 squares · 10 ft');
    await done.click();
    await expect(consoleBrannoc).not.toHaveClass(/player-moving/);
    // The plan can clear one update before the moved position arrives (audit smoke#11).
    await expect.poll(consoleLeft).not.toBe(before);
    const afterMove = await consoleLeft();
    const cellPx = await consoleBrannoc.evaluate((el) =>
      parseFloat((el as unknown as { style: { width: string } }).style.width),
    );
    expect(parseFloat(afterMove) - parseFloat(before)).toBeCloseTo(2 * cellPx, 0);
    // The phone takes no new drag until its own map shows the move done.
    await expect(phoneBrannoc).not.toHaveClass(/planned/);

    // A drop under fog is refused and Brannoc stays put.
    await dragOnPhone(4);
    await phone.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(phone.getByText('You can’t see that spot.')).toBeVisible();
    await phone.getByRole('button', { name: 'OK', exact: true }).click();
    expect(await consoleLeft()).toBe(afterMove);

    // The DM grabbing Brannoc mid-drag wins; the phone's drag ends.
    await dragOnPhone(1, false);
    await expect(page.getByTestId('token-mover')).toHaveText('Smoke phone');
    // Mid-drag the phone keeps a faded copy where Brannoc started and measures the move.
    await expect(phone.getByTestId('pc-move-ghost')).toBeVisible();
    await expect(phone.getByTestId('ruler-label')).toHaveText('1 square · 5 ft');
    // A long press on the map never offers to save the image.
    await expect(phone.locator('.pc-map-art')).toHaveCSS('pointer-events', 'none');
    const dmBox = (await consoleBrannoc.boundingBox())!;
    await page.mouse.move(dmBox.x + dmBox.width / 2, dmBox.y + dmBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(dmBox.x + dmBox.width / 2, dmBox.y + dmBox.height * 1.6, { steps: 4 });
    await page.mouse.up();
    await expect(phone.getByText('The GM moved Brannoc Hale.')).toBeVisible();
    await phone.mouse.up();
    await phone.getByRole('button', { name: 'OK', exact: true }).click();

    // Lock movement: the phone says so.
    await page.getByRole('button', { name: 'Player devices', exact: true }).click();
    // The box shows main's answer, so click and wait rather than check().
    const lockAll = pop.getByRole('checkbox', { name: 'Lock movement' });
    await lockAll.click();
    await expect(lockAll).toBeChecked();
    await expect(phone.getByText('Movement locked by the GM')).toBeVisible();
    await lockAll.click();
    await expect(lockAll).not.toBeChecked();
    await expect(phone.getByText('Movement locked by the GM')).toBeHidden();

    // The DM puts the Owl on the summon list from its compendium page.
    await page.getByRole('tab', { name: 'Compendium', exact: true }).click();
    await page.getByLabel('Search', { exact: true }).fill('owl');
    await page
      .getByRole('option', { name: /^Owl(?!bear)/ })
      .first()
      .click();
    const summonable = page.getByRole('button', { name: 'Available as a companion' });
    await summonable.click();
    await expect(summonable).toHaveAttribute('aria-pressed', 'true');
    // Campaign › Summons lists it, and adds a Wolf from a compendium search.
    await page.getByRole('tab', { name: 'Campaign', exact: true }).click();
    await openCampaignTab(page, 'Companions');
    await expect(page.getByRole('list', { name: 'Companions' })).toContainText('Owl');
    await page.getByLabel('Add a companion from the compendium').fill('wolf');
    await page
      .getByRole('list', { name: 'Compendium creatures' })
      .getByRole('listitem')
      .filter({ hasText: /^Wolf ·/ })
      .getByRole('button', { name: 'Add Wolf to the list' })
      .click();
    await expect(page.getByRole('list', { name: 'Companions' })).toContainText('Wolf');
    await expect(page.getByRole('tab', { name: /^Companions/ })).toHaveText('Companions (2)');

    // The phone summons one beside Brannoc, then three more with Options, and dismisses one.
    const tokensBefore = await phone.getByTestId('pc-token').count();
    await tools.getByRole('button', { name: 'Companions' }).click();
    await phone.getByRole('button', { name: 'Add a companion' }).click();
    await phone.getByRole('button', { name: 'Add Owl', exact: true }).click();
    await expect(phone.getByTestId('pc-token')).toHaveCount(tokensBefore + 1);
    await expect(phone.getByRole('button', { name: 'Remove Owl from play' })).toBeVisible();
    await phone.getByRole('button', { name: 'Add a companion' }).click();
    await phone.getByRole('button', { name: 'Options for Owl' }).click();
    await phone.getByRole('button', { name: 'More', exact: true }).click();
    await phone.getByRole('button', { name: 'More', exact: true }).click();
    await phone.getByRole('button', { name: 'Summon 3 × Owl' }).click();
    for (const n of [2, 3, 4]) {
      await expect(phone.getByRole('button', { name: `Remove Owl ${n} from play` })).toBeVisible();
    }
    await expect(phone.getByTestId('pc-token')).toHaveCount(tokensBefore + 4);
    await phone.getByRole('button', { name: 'Remove Owl 4 from play' }).click();
    await phone.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(phone.getByRole('button', { name: 'Remove Owl 4 from play' })).toHaveCount(0);
    await expect(phone.getByTestId('pc-token')).toHaveCount(tokensBefore + 3);
    // The console's map shows who summoned it.
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page
      .getByTestId('console-token')
      .filter({ has: page.locator('[title="Owl 2"]') })
      .click();
    await expect(page.getByTestId('summon-source')).toHaveText(
      'Summoned for Brannoc Hale by Smoke phone',
    );

    // Ask me first: a summon waits for the DM's Accept.
    await page.getByRole('button', { name: 'Player devices', exact: true }).click();
    await pop.getByRole('combobox', { name: 'Player summoning' }).selectOption('approval');
    await expect(pop.getByRole('combobox', { name: 'Player summoning' })).toHaveValue('approval');
    await phone.getByRole('button', { name: 'Add a companion' }).click();
    await phone.getByRole('button', { name: 'Options for Owl' }).click();
    await phone.getByRole('button', { name: 'Fewer', exact: true }).click();
    await phone.getByRole('button', { name: 'Fewer', exact: true }).click();
    await phone.getByRole('button', { name: 'Summon Owl' }).click();
    await expect(phone.getByText(/Asked the GM to summon Owl/)).toBeVisible();
    await phone.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(pop.getByText('Smoke phone wants to summon Owl for Brannoc Hale')).toBeVisible();
    await pop.getByRole('button', { name: /^Accept / }).click();
    await expect(phone.getByRole('button', { name: 'Remove Owl 4 from play' })).toBeVisible();
    await tools.getByRole('button', { name: 'Companions' }).click();

    // Approval mode: a second device asks to take Brannoc over and the DM accepts.
    const openPop = async () => {
      await page.getByRole('tab', { name: 'VTT', exact: true }).click();
      if (!(await pop.isVisible()))
        await page.getByRole('button', { name: 'Player devices', exact: true }).click();
      await expect(pop).toBeVisible();
    };
    await openPop();
    await pop.getByRole('combobox', { name: 'Getting a character back' }).selectOption('approval');
    const tabletPromise = app.waitForEvent('window');
    await app.evaluate(({ BrowserWindow }, target) => {
      const win = new BrowserWindow({
        width: 400,
        height: 800,
        title: 'tablet',
        webPreferences: { partition: 'smoke-tablet' },
      });
      void win.loadURL(target);
    }, url);
    const tablet = await tabletPromise;
    await expect(tablet.getByRole('heading', { name: 'Pick your character' })).toBeVisible({
      timeout: 15_000,
    });
    await tablet.getByLabel('This device’s name (optional)').fill('Smoke tablet');
    await tablet.getByRole('button', { name: /Brannoc Hale/ }).click();
    await tablet.getByRole('button', { name: 'Take over' }).click();
    await expect(tablet.getByText('Asked the GM for Brannoc Hale…')).toBeVisible();
    await expect(page.getByTestId('players-waiting')).toBeVisible();
    await openPop();
    await expect(pop.getByText('Smoke tablet wants to take over Brannoc Hale')).toBeVisible();
    await pop.getByRole('button', { name: /^Accept / }).click();
    await expect(tablet.getByRole('button', { name: 'Brannoc Hale, open health' })).toBeVisible();
    await tablet
      .getByRole('navigation', { name: 'Character tools' })
      .getByRole('button', { name: 'Companions' })
      .click();
    await expect(
      tablet.getByRole('button', { name: 'Remove Hesper Quill from play' }),
    ).toBeVisible();
    await expect(phone.getByRole('heading', { name: 'Pick your character' })).toBeVisible();
    await expect(phone.getByText('Brannoc Hale was picked up on another device.')).toBeVisible();

    // Give to…: the DM hands Tobin to the phone from his token on the map.
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page
      .getByTestId('console-token')
      .filter({ has: page.locator('[title="Tobin Marsh"]') })
      .click();
    await page.getByRole('button', { name: 'Give Tobin Marsh to a player' }).click();
    await page
      .getByRole('dialog', { name: 'Give Tobin Marsh to a player' })
      .getByRole('button', { name: 'Smoke phone' })
      .click();
    await expect(phone.getByRole('button', { name: 'Tobin Marsh, open health' })).toBeVisible();

    // The DM releases him: back to the picker, nothing else changes.
    await openPop();
    await pop.getByRole('button', { name: 'Release Brannoc Hale' }).click();
    await expect(tablet.getByRole('heading', { name: 'Pick your character' })).toBeVisible();

    // Stop: the pages say so.
    await pop.getByRole('button', { name: 'Stop' }).click();
    await expect(phone.getByText('The GM stopped the table')).toBeVisible();
    await expect(tablet.getByText('The GM stopped the table')).toBeVisible();

    // The phone windows are the test's own; the app quits when its last window closes.
    await tablet.close();
    await phone.close();
    expect(rendererErrors).toEqual([]);
  } catch (err) {
    // A failure on CI keeps what main logged (the table server, the map image it was sent).
    await keepLogs({ library, userData }, { app });
    throw err;
  } finally {
    await closeApp(app);
    await removeTemp(userData, library);
  }
});
