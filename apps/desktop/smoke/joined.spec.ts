import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { keepLogs } from './keepLogs';
import { expect, test, type Page } from '@playwright/test';
import { fieldPdf } from './fieldPdf';
import { chooseGameMaster } from './firstRun';
import {
  collectRendererErrors,
  launchTrifold as launch,
  openCampaignTab,
  removeTemp,
  requireLan,
  settledBox,
  tempDir,
  firstWindow,
} from './launch';

/**
 * Join a campaign (docs/PLAYER-MODE.md) with two real copies of the app on one machine: a GM's
 * Trifold with the sample campaign and Let players join on, and a player's Trifold, with its own
 * user data and Library and player mode switched on, that joins that table. The player joins by
 * the address the GM's Trifold shows, which works on any network; when the network also carries
 * the search (mDNS), the table is found by itself and the test says so. The player then opens the
 * campaign, picks a character and sees the GM's live map in the player console.
 */

const PORT = 18140;
/** A one-pixel PNG, for a character's picture. */
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function campaignsPage(page: Page) {
  await page
    .getByRole('navigation', { name: 'Library' })
    .getByRole('button', { name: 'Campaigns', exact: true })
    .click();
}

test('a player’s Trifold joins a GM’s table on the local network', async () => {
  // Two launches and long waits: more than the one-launch default (audit smoke#1).
  test.slow();
  const gmData = await tempDir('trifold-gm-data-');
  const gmLibrary = await tempDir('trifold-gm-library-');
  const playerData = await tempDir('trifold-player-data-');
  const playerLibrary = await tempDir('trifold-player-library-');
  // Where the GM's player pack is written, beside the temp folders (ADR 0064).
  const packPath = join(playerLibrary, '..', `greyford-${Date.now()}.trifold-players`);

  const gm = await launch(gmData, gmLibrary, { TRIFOLD_TABLE_PORT: String(PORT) });
  let player: Awaited<ReturnType<typeof launch>> | null = null;
  try {
    // The GM opens the sample campaign and lets players join.
    const gmPage = await firstWindow(gm);
    const gmErrors = collectRendererErrors(gm);
    await chooseGameMaster(gmPage);
    await campaignsPage(gmPage);
    await expect(gmPage.getByRole('button', { name: 'Create campaign' })).toBeVisible();
    await gmPage
      .locator('.campaign-card')
      .filter({ hasText: 'The Lantern at Greyford' })
      .getByRole('button', { name: 'Open', exact: true })
      .click({ timeout: 30_000 });
    await gmPage.getByRole('tab', { name: 'VTT', exact: true }).click();
    await gmPage.getByRole('button', { name: 'Player devices', exact: true }).click();
    const pop = gmPage.getByRole('dialog', { name: 'Player devices' });
    await pop.getByRole('button', { name: 'Let players join' }).click();
    const ipText = pop.locator('.join-ip').first();
    const noLan = pop.getByText(/No private network address/);
    await expect(ipText.or(noLan)).toBeVisible({ timeout: 15_000 });
    await requireLan(noLan);
    const url = (await ipText.textContent())!.trim();
    await gmPage.keyboard.press('Escape');

    // The GM goes live with a map, so there is a table to see (ADR 0046).
    await gmPage.getByTestId('live-strip').getByRole('button', { name: 'Go live (tray)' }).click();
    const sceneRow = gmPage.getByTestId('scene-row').filter({ hasText: 'The Wayside Lamp' });
    const scenesButton = gmPage
      .getByTestId('dock')
      .getByRole('button', { name: 'Scenes tool', exact: true });
    await expect(async () => {
      if (!(await sceneRow.isVisible())) await scenesButton.click();
      await expect(sceneRow).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await sceneRow.click();
    await sceneRow.press('Enter');
    await expect(gmPage.getByTestId('live-status')).toHaveText('Live: The Wayside Lamp');
    // Brannoc's token on the map, so the player has one to move.
    await gmPage.getByRole('button', { name: 'Add player characters' }).click();
    await gmPage.getByRole('button', { name: 'Place Brannoc Hale' }).click();
    const canvas = await settledBox(gmPage.getByTestId('map-canvas'));
    await gmPage.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await expect(
      gmPage.getByTestId('console-token').filter({ has: gmPage.locator('[title="Brannoc Hale"]') }),
    ).toHaveCount(1);

    // The player's Trifold: its own computer's worth of user data and Library.
    player = await launch(playerData, playerLibrary);
    const page = await firstWindow(player);
    const playerErrors = collectRendererErrors(player);

    // The first-run choice (ADR 0077): a new Library asks first. A player's
    // gets no sample campaign, and opens on Join a campaign.
    await page
      .getByTestId('first-run')
      .getByRole('button', { name: /^Player/ })
      .click();
    await expect(page.getByTestId('join-campaign')).toBeVisible();

    // Characters (ADR 0068): the player makes a Trifold character in their Library; its sheet
    // works its numbers out, and the file lands in characters/.
    await page
      .getByRole('navigation', { name: 'Library' })
      .getByRole('button', { name: 'Characters', exact: true })
      .click();
    await page.getByRole('button', { name: 'New character' }).click();
    const newCharacter = page.getByTestId('new-character');
    await newCharacter.getByRole('radio', { name: 'Trifold character' }).check();
    await newCharacter.getByRole('radio', { name: 'Blank sheet' }).check();
    await newCharacter.getByLabel('Character name').fill('Sam’s rogue');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    // A blank sheet opens in its editing state (ADR 0084). A narrow one (CI's screens are
    // narrow) keeps abilities under an Abilities tab.
    const editor = page.getByTestId('sheet-editor');
    await expect(editor).toBeVisible();
    const editAbilities = editor.getByRole('tab', { name: 'Abilities' });
    if (await editAbilities.isVisible()) await editAbilities.click();
    await editor.getByRole('spinbutton', { name: 'Dexterity', exact: true }).fill('16');
    await expect(editor.getByRole('button', { name: 'AC 13, Dex' })).toBeVisible();
    await expect(async () => {
      const [file] = await readdir(join(playerLibrary, 'characters'));
      const saved = JSON.parse(await readFile(join(playerLibrary, 'characters', file!), 'utf8'));
      expect(saved).toMatchObject({ name: 'Sam’s rogue', kind: 'trifold' });
      expect(saved.sheet.abilities.dex).toBe(16);
    }).toPass({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Back to characters' }).click();
    await expect(page.getByTestId('character-row')).toContainText('Level 1 · AC 13 · 10 HP');

    // The guided builder (docs/BUILDER.md) on the bundled SRD 5.2.1: a Fighter, a Soldier, a
    // Human, the standard array; nothing is written until Finish.
    await page.getByRole('button', { name: 'New character' }).click();
    await newCharacter.getByRole('radio', { name: 'Trifold character' }).check();
    await newCharacter.getByRole('radio', { name: 'Guided builder' }).check();
    await newCharacter.getByLabel('Character name').fill('Tamsin');
    await newCharacter.getByRole('button', { name: 'Start building' }).click();
    const builder = page.getByTestId('guided-builder');
    await builder.getByRole('radio', { name: /^Fighter/ }).click();
    await builder.getByRole('checkbox', { name: 'Athletics' }).click();
    await builder.getByRole('checkbox', { name: 'Perception' }).click();
    await builder.getByRole('button', { name: 'Next' }).click();
    await builder.getByRole('radio', { name: /^Soldier/ }).click();
    await builder.getByRole('radio', { name: /^Human/ }).click();
    await builder.getByRole('button', { name: 'Next' }).click();
    for (const [ability, value] of [
      ['Strength', '15'],
      ['Constitution', '14'],
      ['Dexterity', '13'],
      ['Wisdom', '12'],
      ['Charisma', '10'],
      ['Intelligence', '8'],
    ] as const) {
      await builder
        .getByRole('combobox', { name: ability, exact: true })
        .selectOption({ label: value });
    }
    await builder.getByRole('combobox', { name: 'Plus 2' }).selectOption('str');
    await builder.getByRole('combobox', { name: 'Plus 1' }).selectOption('con');
    await builder.getByRole('button', { name: 'Next' }).click();
    // Features (ADR 0085): the Fighter's Fighting Style feat and three weapon masteries.
    const features = builder.getByTestId('builder-features');
    await features.getByRole('combobox', { name: 'Fighting Style' }).selectOption('Defense');
    for (const [i, weapon] of ['Longsword', 'Greataxe', 'Shortbow'].entries()) {
      await features
        .getByRole('combobox', { name: `Weapon Mastery ${i + 1}` })
        .selectOption(weapon);
    }
    await builder.getByRole('button', { name: 'Next' }).click();
    // Equipment, option A for both: the Fighter's chain mail makes AC 16, its weapons and the
    // Soldier's are attacks, and both options' gold adds up.
    await expect(builder.getByTestId('kit-summary')).toContainText('AC 16');
    await expect(builder.getByTestId('kit-summary')).toContainText('18 GP');
    await builder.getByRole('button', { name: 'Next' }).click();
    // Hit die maximum (d10) plus Con (15: +2) at 1st level.
    await expect(builder.getByTestId('builder-review').getByLabel('Numbers')).toContainText('12');
    await builder.getByRole('button', { name: 'Finish' }).click();
    // A filled sheet opens to read; Edit turns it into its editing state (ADR 0084).
    await expect(page.getByTestId('sheet-view')).toContainText('Fighter 1 · Human · Soldier');
    await expect(page.getByTestId('sheet-view')).toContainText('Fighting Style: Defense');
    // The sheet has only just appeared and is still settling (the rules check's warning arrives
    // beside Edit a moment later and moves it), so a click can land as the button moves and do
    // nothing. Press until the sheet is in its editing state.
    await expect(async () => {
      const edit = page.getByRole('button', { name: 'Edit Tamsin' });
      if (await edit.isVisible()) await edit.click({ timeout: 2_000 });
      await expect(page.getByTestId('sheet-editor')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    // Level up: Fighter 2, fixed hit points (d10: 6, plus Con +2), beside the classes.
    await page.getByRole('button', { name: /^Who they are/ }).click();
    await expect(page.getByRole('textbox', { name: 'Class 1', exact: true })).toHaveValue(
      'Fighter',
    );
    await page.getByRole('button', { name: 'Level up' }).click();
    await expect(page.getByTestId('level-up')).toContainText('Level up to Fighter 2');
    await expect(page.getByTestId('levelup-hp')).toContainText('+8 HP, 20 in all');
    await page.getByTestId('level-up').getByRole('button', { name: 'Level up' }).click();
    await expect(page.getByTestId('level-up')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to characters' }).click();
    await expect(page.getByTestId('character-row')).toHaveCount(2);
    await expect(page.getByTestId('character-row').filter({ hasText: 'Tamsin' })).toContainText(
      'Fighter 2 · AC 16 · 20 HP',
    );

    // Import from PDF (ADR 0073): a fillable sheet, made here with SRD content and without the
    // form dictionary the app export also lacks, read by pdf.js in main and previewed first.
    const sheetPdf = join(playerData, 'orrin.pdf');
    await writeFile(
      sheetPdf,
      fieldPdf(
        [
          { name: 'CharacterName', value: 'Orrin Vale', rect: [48, 710, 221, 731] },
          { name: 'ClassLevel', value: 'Wizard 1', rect: [270, 728, 376, 744] },
          { name: 'Race ', value: 'Dwarf', rect: [269, 702, 376, 718] },
          { name: 'Background', value: 'Sage', rect: [384, 728, 470, 744] },
          { name: 'INT', value: '+3', rect: [37, 397, 78, 423] },
          { name: 'INTmod', value: '16', rect: [46, 377, 68, 390] },
          { name: 'AC', value: '12', rect: [234, 626, 261, 651] },
          { name: 'HPMax', value: '8', rect: [291, 585, 380, 595] },
          { name: 'Spells 1014', value: 'Fire Bolt', rect: [40, 607, 199, 620], page: 3 },
        ],
        { withForm: false },
      ),
    );
    await player.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, sheetPdf);
    // The PDF is chosen and read in New character, and who it holds is shown before the
    // sheet opens to check over.
    await page.getByRole('button', { name: 'New character' }).click();
    await newCharacter.getByRole('radio', { name: 'Trifold character' }).check();
    await newCharacter.getByRole('radio', { name: 'Import from PDF' }).check();
    await newCharacter.getByRole('button', { name: 'Choose PDF…' }).click();
    await expect(newCharacter.getByTestId('character-pdf-picked')).toContainText(
      'Orrin Vale · Wizard 1 · Dwarf',
    );
    await newCharacter.getByRole('button', { name: 'Check the sheet' }).click();
    const pdfImport = page.getByTestId('pdf-import');
    await expect(pdfImport.getByRole('textbox', { name: 'Name' })).toHaveValue('Orrin Vale');
    await expect(pdfImport.getByTestId('sheet-view')).toContainText('Wizard 1 · Dwarf · Sage');
    await pdfImport.getByRole('button', { name: 'Create character' }).click();
    await expect(page.getByTestId('sheet-view')).toContainText('Orrin Vale');
    await page.getByRole('button', { name: 'Back to characters' }).click();
    await expect(page.getByTestId('character-row').filter({ hasText: 'Orrin Vale' })).toContainText(
      'Wizard 1 · AC 12 · 8 HP',
    );

    await campaignsPage(page);
    await page.getByRole('button', { name: 'Join a campaign' }).click();
    const panel = page.getByTestId('join-campaign');
    await expect(panel).toBeVisible();

    // Found by itself where the network carries the search; typed otherwise.
    const found = panel.getByRole('button', { name: 'Join The Lantern at Greyford' });
    const bySearch = await found
      .waitFor({ state: 'visible', timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    test.info().annotations.push({
      type: 'table discovery',
      description: bySearch ? 'the search found the table' : 'not found; joined by address',
    });
    if (bySearch) {
      await found.click();
    } else {
      const typed = panel.getByRole('button', { name: 'Enter an address instead' });
      if (await typed.isVisible()) await typed.click();
      await panel.getByRole('textbox', { name: 'Table address' }).fill(url);
      await panel.getByRole('button', { name: 'Find' }).click();
    }
    await expect(panel.getByText('Join The Lantern at Greyford')).toBeVisible({ timeout: 15_000 });
    await panel.getByRole('textbox', { name: 'Your name at the table' }).fill('Sam');
    await panel.getByRole('button', { name: 'Join', exact: true }).click();

    // The campaign is under Playing; Running, this Library's own, is empty for a player.
    await expect(panel).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Playing' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Running' })).toBeVisible();
    const card = page.getByTestId('playing-campaigns').locator('.campaign-card');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('The Lantern at Greyford');
    await expect(card).toContainText('Playing as Sam');

    // On disk: one folder named by the GM's campaign id, with the address and no claim yet.
    const campaign = JSON.parse(
      await readFile(
        join(gmLibrary, 'campaigns', 'the-lantern-at-greyford', 'campaign.json'),
        'utf8',
      ),
    ) as { id: string };
    const joined = JSON.parse(
      await readFile(join(playerLibrary, 'joined', campaign.id, 'joined.json'), 'utf8'),
    ) as { campaignName: string; displayName: string; addresses: string[]; deviceToken?: string };
    expect(joined).toMatchObject({ campaignName: 'The Lantern at Greyford', displayName: 'Sam' });
    // A typed address is kept as typed. A found table is kept at whichever of the GM's private
    // addresses the search heard first, which on a machine with several adapters need not be the
    // one its Trifold shows.
    if (bySearch) {
      expect(joined.addresses[0]).toMatch(new RegExp(`^\\d+\\.\\d+\\.\\d+\\.\\d+:${PORT}$`));
    } else {
      expect(joined.addresses[0]).toBe(url.replace(/^http:\/\//, ''));
    }
    expect(joined.deviceToken).toBeUndefined();

    // Opening it enters the player console: the GM's shell, the player's tabs, and the picker.
    await card.getByRole('button', { name: 'Open The Lantern at Greyford' }).click();
    await expect(page.getByTestId('joined-crumb')).toHaveText('The Lantern at Greyford');
    // The same bar as the GM's: the mark alone, the switcher, Layouts and Settings.
    await expect(page.getByTestId('topbar').getByRole('button', { name: 'Layouts' })).toBeVisible();
    await expect(
      page.getByTestId('topbar').getByRole('button', { name: 'Settings' }),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'VTT', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Sheets', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Compendium', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Encounters', exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Campaign', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('live-strip')).toHaveCount(0);
    await expect(page.getByTestId('player-link')).toHaveText('At the table', { timeout: 20_000 });
    const table = page.getByTestId('player-table');
    await expect(table.getByRole('heading', { name: 'Pick your character' })).toBeVisible();

    // Picking a character puts the player on the map the TV shows, with its picture from main.
    await table.getByRole('button', { name: /Brannoc Hale/ }).click();
    // No sheet is linked yet, so the player is asked for one above the map (ADR 0078).
    await expect(table.getByRole('region', { name: 'Your sheet for Brannoc Hale' })).toBeVisible({
      timeout: 15_000,
    });
    const mapImage = table.locator('.pc-map image, .pc-map img').first();
    await expect(table.locator('.pc-map')).toBeVisible({ timeout: 15_000 });
    await expect(mapImage).toBeAttached({ timeout: 15_000 });
    const src = (await mapImage.getAttribute('href')) ?? (await mapImage.getAttribute('src')) ?? '';
    expect(src).toMatch(/^trifold-media:\/\/table\//);
    // The picture really loads: main fetched it from the GM's table.
    expect(
      await page.evaluate(async (u) => (await fetch(u)).headers.get('content-type'), src),
    ).toBe('image/jpeg');

    // Moving the player's token is a plan until Move here, which a real click must reach.
    const myToken = table.locator('.pc-token.mine.movable').first();
    await expect(myToken).toBeVisible({ timeout: 15_000 });
    const box = await settledBox(myToken);
    const startAt = await myToken.getAttribute('style');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 4 });
    await page.mouse.move(box.x + box.width * 2.5, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    const moveBanner = table.locator('.player-move');
    await expect(moveBanner).toContainText('Moving Brannoc Hale');
    await moveBanner.getByRole('button', { name: 'Move here' }).click();
    await expect(moveBanner).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => myToken.getAttribute('style'), { timeout: 10_000 }).not.toBe(startAt);

    // My characters: the player's row, built like the GM's party rows. Damage and a condition go
    // to the GM's table as requests, and the row shows what the table says back.
    const row = page
      .getByTestId('my-characters')
      .getByTestId('my-character')
      .filter({ hasText: 'Brannoc Hale' });
    const chip = row.getByRole('button', { name: "Change Brannoc Hale's HP" });
    await expect(chip).toHaveText(/^HP \d+\/\d+$/);
    const full = (await chip.textContent())!;
    await chip.click();
    await row.getByRole('spinbutton', { name: 'Amount for Brannoc Hale' }).fill('3');
    await row.getByRole('button', { name: 'Damage', exact: true }).click();
    await expect(chip).not.toHaveText(full, { timeout: 10_000 });
    await row.getByRole('button', { name: 'Add a condition to Brannoc Hale' }).click();
    await row.getByRole('menuitem', { name: 'Prone', exact: true }).click();
    await expect(row.getByText('Prone')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('initiative-tool')).toContainText('No fight is running.');

    // Sheets (ADR 0069): the player links the character made in their Library to this campaign
    // and reads it on the Sheets tab, worked out, with the table's live HP above it.
    await page
      .getByTestId('my-characters')
      .getByRole('combobox', { name: 'Link a character' })
      .selectOption({ label: 'Sam’s rogue' });
    await expect(page.getByTestId('character-link')).toContainText('Your sheet: Sam’s rogue');
    // The sheet's name goes onto the card at once (ADR 0093), so the row is named for it.
    await page
      .getByTestId('my-characters')
      .getByRole('button', { name: 'Open Sam’s rogue’s sheet' })
      .click({ timeout: 15_000 });
    const sheet = page.getByTestId('sheet-view');
    await expect(sheet).toContainText('Sam’s rogue');
    await expect(sheet.getByLabel('Numbers')).toContainText('13');
    await expect(page.getByTestId('sheet-live')).toContainText('Prone');
    // Rolling from the sheet (ADR 0075): Table is the default, so the GM's Trifold makes the
    // roll and it comes back named for what it was. Dexterity 16 makes Stealth +3.
    // A narrow sheet (CI's screens are narrow) keeps skills under an Abilities tab (ADR 0080).
    const abilitiesTab = sheet.getByRole('tab', { name: 'Abilities' });
    if (await abilitiesTab.isVisible()) await abilitiesTab.click();
    await sheet.getByRole('button', { name: 'Roll Stealth check' }).click();
    // The turn bar's readout (ADR 0080): the total, the roll's name, then the dice.
    await expect(sheet.getByTestId('sheet-last-roll')).toContainText(/Stealth check.*1d20\+3/, {
      timeout: 10_000,
    });
    // It rises from the Dice button on both consoles (ADR 0099), made away from the Dice pop-up;
    // the GM's opens the pop-up's Table tab on it.
    await expect(page.getByTestId('roll-float')).toContainText('Stealth check');
    const gmFloat = gmPage.getByTestId('roll-float');
    await expect(gmFloat).toContainText('Stealth check', { timeout: 10_000 });
    await gmFloat.click();
    const gmTable = gmPage.getByRole('dialog', { name: 'Dice' });
    await expect(gmTable.getByRole('tab', { name: /^Table/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(gmTable.getByTestId('latest-roll')).toContainText('Stealth check');
    await gmPage.keyboard.press('Escape');
    await expect
      .poll(
        async () =>
          JSON.parse(
            await readFile(join(playerLibrary, 'joined', campaign.id, 'joined.json'), 'utf8'),
          ).sheets?.[0]?.characterId as string | undefined,
      )
      .toBeTruthy();
    // The player owns the character (ADR 0093): linking sends the sheet's numbers to the card at
    // once, and the GM is told what changed, with nothing to accept or dismiss. The player then
    // names the character as the card was named, and that change reaches the card the same way.
    await gmPage.getByRole('tab', { name: 'VTT', exact: true }).click();
    await gmPage.getByRole('button', { name: 'Player devices', exact: true }).click();
    const notice = pop.getByTestId('sheet-notice');
    await expect(notice).toContainText('changes to Brannoc Hale', { timeout: 15_000 });
    await expect(notice).toContainText('Name Brannoc Hale → Sam’s rogue');
    await expect(notice).toContainText(/AC \d+ → 13/);
    await expect(notice.getByRole('button', { name: /dismiss/i })).toHaveCount(0);
    await notice.getByRole('button', { name: /^Got it/ }).click();
    await expect(notice).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit Sam’s rogue', exact: true }).click();
    await page
      .getByTestId('sheet-editor')
      .getByRole('textbox', { name: 'Character name' })
      .fill('Brannoc Hale');
    await page
      .getByRole('region', { name: 'Editing' })
      .getByRole('button', { name: 'Done', exact: true })
      .click();
    await expect(notice).toContainText('Name Sam’s rogue → Brannoc Hale', { timeout: 15_000 });
    await notice.getByRole('button', { name: /^Got it/ }).click();
    // The character's picture becomes the PC card's portrait, and so its token art (ADR 0101):
    // fitted in the player's Trifold, kept in the GM's campaign under tokens/, and the GM is told.
    const picturePng = join(playerData, 'brannoc.png');
    await writeFile(picturePng, Buffer.from(ONE_PIXEL_PNG, 'base64'));
    await player.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, picturePng);
    await sheet.getByRole('button', { name: 'Add a picture of Brannoc Hale' }).click();
    await expect(notice).toContainText('New picture', { timeout: 15_000 });
    await notice.getByRole('button', { name: /^Got it/ }).click();
    const gmPcs = join(gmLibrary, 'campaigns', 'the-lantern-at-greyford', 'pcs');
    const brannocPortrait = async () => {
      for (const f of await readdir(gmPcs)) {
        const pc = JSON.parse(await readFile(join(gmPcs, f), 'utf8'));
        if (pc.name === 'Brannoc Hale') return pc.portrait as string | undefined;
      }
      return undefined;
    };
    await expect
      .poll(brannocPortrait, { timeout: 10_000 })
      .toMatch(/^tokens\/[0-9A-Z]{26}\.(png|webp)$/);
    const kept = await readFile(
      join(gmLibrary, 'campaigns', 'the-lantern-at-greyford', (await brannocPortrait())!),
    );
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThanOrEqual(180 * 1024);
    await expect(row).toContainText('AC 13', { timeout: 10_000 });
    // Linked, the setup card is gone, and the GM reads the sheet on the PC card (ADR 0078).
    await expect(table.getByTestId('sheet-setup')).toHaveCount(0);
    await gmPage.keyboard.press('Escape');
    await gmPage.getByRole('tab', { name: 'Campaign', exact: true }).click();
    await openCampaignTab(gmPage, 'Party');
    await gmPage.getByRole('button', { name: 'Read Brannoc Hale’s sheet' }).click({
      timeout: 15_000,
    });
    const shared = gmPage.getByTestId('player-sheet');
    await expect(shared).toContainText('Shared from Sam’s Trifold');
    await expect(shared.getByTestId('sheet-view').getByLabel('Numbers')).toContainText('13');
    await gmPage.getByRole('button', { name: 'Back to the party' }).click();
    await gmPage.getByRole('tab', { name: 'VTT', exact: true }).click();
    await gmPage.getByRole('button', { name: 'Player devices', exact: true }).click();

    // Bringing a character (ADR 0093): holding nothing, the player picks their character, and the
    // table adds it by itself. The card it had knows it (the sheet taught it), so it comes back:
    // no second card, and nothing for the GM to read.
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page
      .getByTestId('my-characters')
      .getByRole('button', { name: 'Switch character' })
      .click();
    await expect(table.getByRole('heading', { name: 'Pick your character' })).toBeVisible();
    await table
      .getByRole('region', { name: 'Bringing a new character?' })
      .getByRole('combobox', { name: 'Use a character from your Library' })
      .selectOption({ label: 'Brannoc Hale' });
    await expect(table.getByRole('heading', { name: 'Pick your character' })).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(row).toContainText('AC 13');
    await expect(page.getByRole('button', { name: /^Ask your GM to add/ })).toHaveCount(0);

    // Take another character (ADR 0091): the PC held stays and is left out of the picker. A new
    // character brought there gets a new card at once, and the GM is told who brought whom.
    await page
      .getByTestId('my-characters')
      .getByRole('button', { name: 'Take another character' })
      .click();
    await expect(table.getByTestId('taking-another')).toContainText('You keep Brannoc Hale.');
    await expect(
      table.locator('.pc-pick-list').getByRole('button', { name: /Brannoc Hale/ }),
    ).toHaveCount(0);
    await table
      .getByRole('region', { name: 'Bringing a new character?' })
      .getByRole('combobox', { name: 'Use a character from your Library' })
      .selectOption({ label: 'Tamsin' });
    const brought = pop.getByTestId('sheet-notice').filter({ hasText: 'brought Tamsin' });
    await expect(brought).toContainText('Fighter 2 · AC 16 · 20 HP', { timeout: 15_000 });
    // Tamsin's is the only notice: Brannoc coming back brought none, and any would have come
    // before this one (audit smoke#6).
    await expect(pop.getByTestId('sheet-notice')).toHaveCount(1);
    await brought.getByRole('button', { name: /^Got it/ }).click();
    await expect(table.getByTestId('taking-another')).toHaveCount(0, { timeout: 15_000 });
    await expect(table.locator('.pc-map')).toBeVisible();
    const tamsinRow = page
      .getByTestId('my-characters')
      .getByTestId('my-character')
      .filter({ hasText: 'Tamsin' });
    await expect(tamsinRow).toBeVisible();
    await gmPage.keyboard.press('Escape');

    // Removing a character (ADR 0093). The GM takes Tamsin out: Sam's Trifold lets her go and
    // says so, and she leaves the campaign in Sam's Library too.
    await gmPage.getByRole('tab', { name: 'Campaign', exact: true }).click();
    await openCampaignTab(gmPage, 'Party');
    await gmPage.getByRole('button', { name: 'Remove Tamsin from the campaign' }).click();
    await gmPage
      .getByRole('group', { name: 'Remove Tamsin?' })
      .getByRole('button', { name: 'Remove', exact: true })
      .click();
    const leftList = gmPage.getByTestId('party-left');
    await expect(leftList).toContainText('TamsinRemoved by you');
    const told = page.getByTestId('sync-notice').filter({ hasText: 'Your GM took Tamsin' });
    await expect(told).toContainText(
      'Your GM took Tamsin out of The Lantern at Greyford. Tamsin is still in your Library.',
      { timeout: 15_000 },
    );
    await told.getByRole('button', { name: /^Got it/ }).click();
    await expect(tamsinRow).toHaveCount(0);
    // Added again, she gets her card back.
    await page
      .getByTestId('my-characters')
      .getByRole('combobox', { name: 'Add a character' })
      .selectOption({ label: 'Tamsin' });
    await expect(tamsinRow).toBeVisible({ timeout: 15_000 });
    await expect(leftList).toHaveCount(0);
    // Then Sam takes her out: the card waits under Left the campaign, and the GM is told.
    // The row can draw again just after she is added back (the table's answer landing), which
    // closes the confirm under the click: ask again until Remove is pressed, never twice once
    // her row is gone.
    await expect(async () => {
      if ((await tamsinRow.count()) === 0) return;
      const confirm = page.getByRole('group', { name: 'Remove Tamsin?' });
      if (!(await confirm.isVisible())) {
        await page
          .getByRole('button', { name: 'Remove Tamsin from this campaign' })
          .click({ timeout: 5_000 });
      }
      await confirm.getByRole('button', { name: 'Remove', exact: true }).click({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await expect(tamsinRow).toHaveCount(0, { timeout: 15_000 });
    await expect(leftList).toContainText('TamsinTaken out by their player');
    await gmPage.getByRole('tab', { name: 'VTT', exact: true }).click();
    await gmPage.getByRole('button', { name: 'Player devices', exact: true }).click();
    const tookOut = pop.getByTestId('sheet-notice').filter({ hasText: 'took Tamsin out' });
    await expect(tookOut).toContainText('Sam took Tamsin out of the campaign');
    await tookOut.getByRole('button', { name: /^Got it/ }).click();
    const again = pop.getByTestId('sheet-notice').filter({ hasText: 'brought Tamsin' });
    await again.getByRole('button', { name: /^Got it/ }).click();
    await expect(pop.getByTestId('sheet-notice')).toHaveCount(0);
    await gmPage.keyboard.press('Escape');

    // With the dock collapsed to its icons, a tool opens as a fly-out and still reads the table.
    await page.getByRole('button', { name: 'Collapse dock to icons' }).click();
    await page.getByRole('button', { name: 'My characters tool' }).click();
    const fly = page.getByRole('dialog', { name: 'My characters' });
    await expect(fly.getByTestId('my-character').filter({ hasText: 'Brannoc Hale' })).toBeVisible();
    await page.getByRole('button', { name: 'Initiative tool' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Initiative' }).getByTestId('initiative-tool'),
    ).toContainText('No fight is running.');
    await page.getByRole('button', { name: 'Close flyout' }).click();
    await page.getByRole('button', { name: 'Expand dock' }).click();

    // Quick notes are the player's own, saved in the joined campaign and nowhere else.
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${mod}+n`);
    await page.getByRole('textbox', { name: 'Quick note title' }).fill('The ferryman lied');
    await page.keyboard.press(`${mod}+s`);
    await expect(page.getByTestId('quick-note-row')).toHaveText(/The ferryman lied/, {
      timeout: 10_000,
    });
    const own = join(playerLibrary, 'joined', campaign.id);
    expect(await readdir(join(own, 'notes'))).toHaveLength(1);

    // Search covers the player's own notes, and a found note opens in Quick notes.
    await page.keyboard.press(`${mod}+f`);
    await page.keyboard.type('ferryman');
    await expect(page.getByTestId('pop').getByText('The ferryman lied')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('note-pane').getByLabel('Title')).toHaveValue(
      'The ferryman lied',
    );

    // Dice from the strip: a roll stays on this computer, and a pinned one is kept the same way.
    // The strip's quick pool shows wherever the window has room for it.
    const width = (await page.evaluate('window.innerWidth')) as number;
    if (width > 800) {
      await expect(page.getByTestId('player-strip').getByTestId('dice-pool-compact')).toBeVisible();
    }
    await page
      .getByTestId('player-strip')
      .getByRole('button', { name: 'Dice', exact: true })
      .click();
    const dice = page.getByRole('dialog', { name: 'Dice' });
    // Table is the default: the roll is made on the GM's computer and lands in both roll logs,
    // named for the player's character (ADR 0059).
    await expect(page.getByTestId('roll-mode')).toHaveText('Table');
    await dice.getByRole('textbox', { name: 'Dice expression' }).fill('2d6+1');
    await dice.getByRole('button', { name: 'Roll typed' }).click();
    const mine = dice.getByTestId('latest-roll');
    // A table roll comes back from the GM's computer: until it does, the latest roll is still
    // the Stealth check made from the sheet earlier, which is Brannoc's and a table roll too.
    await expect(mine).toContainText('2d6+1', { timeout: 10_000 });
    await expect(mine).toContainText('Brannoc Hale');
    await expect(mine).toContainText('table');
    // The total tumbles before it settles: read it once it has.
    const settled = '[data-testid="roll-reveal"][data-settled="true"]';
    // Settled and showing a number: a slow machine can show the placeholder for a moment first.
    await expect(mine.locator(settled)).toHaveText(/^\d+$/, { timeout: 10_000 });
    const total = (await mine.locator(settled).textContent())!.trim();
    await gmPage
      .getByTestId('live-strip')
      .getByRole('button', { name: 'Dice', exact: true })
      .click();
    const gmDice = gmPage.getByRole('dialog', { name: 'Dice' });
    // The players' rolls are in the Table tab (ADR 0099).
    await gmDice.getByRole('tab', { name: /^Table/ }).click();
    const theirs = gmDice.getByTestId('latest-roll');
    await expect(theirs).toContainText('Brannoc Hale');
    await expect(theirs).toContainText('2d6+1');
    await expect(theirs.locator(settled)).toHaveText(total, { timeout: 10_000 });
    // Private: rolled on the player's computer, and the GM's log hears nothing of it.
    await dice.getByRole('button', { name: 'Private' }).click();
    await dice.getByRole('textbox', { name: 'Dice expression' }).fill('3d4');
    await dice.getByRole('button', { name: 'Roll typed' }).click();
    await expect(dice.getByTestId('latest-roll')).toContainText('3d4');
    await expect(page.getByTestId('roll-mode')).toHaveText('Private');
    // A table roll after it: the table's messages keep their order, so once this reaches the
    // GM, a private roll that leaked would have arrived before it (audit smoke#5).
    await dice.getByRole('button', { name: 'Table' }).click();
    await dice.getByRole('textbox', { name: 'Dice expression' }).fill('1d8');
    await dice.getByRole('button', { name: 'Roll typed' }).click();
    await expect(theirs).toContainText('1d8', { timeout: 10_000 });
    // Three table rolls: the Stealth check from the sheet, the 2d6+1 and the 1d8; not the 3d4.
    const gmLog = gmDice.getByRole('list', { name: 'Roll log' });
    await expect(gmLog.getByRole('listitem')).toHaveCount(3);
    await expect(gmLog).not.toContainText('3d4');
    await gmPage.keyboard.press('Escape');
    await dice.getByRole('button', { name: 'Table' }).click();
    await dice.getByRole('button', { name: 'Pin 2d6+1' }).click();
    const pinName = dice.getByRole('textbox', { name: 'Name for the pinned 2d6+1 roll' });
    await pinName.fill('Greatsword');
    await pinName.press('Enter');
    await expect(dice.getByTestId('pinned-roll')).toContainText('Greatsword');
    await expect(async () => {
      const [file] = await readdir(join(own, 'pinnedRolls'));
      const pin = JSON.parse(await readFile(join(own, 'pinnedRolls', file!), 'utf8')) as {
        name: string;
      };
      expect(pin.name).toBe('Greatsword');
    }).toPass({ timeout: 10_000 });
    await page.keyboard.press('Escape');

    // Shared content (ADR 0060): the GM makes a homebrew item and shares it from its page; the
    // player's Trifold fetches it and shows it in this campaign's compendium, to read only.
    await gmPage.evaluate(`(async () => {
      const [hit] = await window.trifold.compendium.suggest('Lantern', { limit: 20 });
      const copy = await window.trifold.homebrew.draft(hit.id);
      await window.trifold.homebrew.save({ ...copy, name: 'Greyford Lantern', displayName: 'Greyford Lantern' });
    })()`);
    await gmPage.keyboard.press(`${mod}+f`);
    await gmPage.keyboard.type('Greyford Lantern');
    await expect(gmPage.getByTestId('pop').getByText('Greyford Lantern').first()).toBeVisible({
      timeout: 10_000,
    });
    await gmPage.keyboard.press('Enter');
    await gmPage.getByRole('button', { name: 'Share with players' }).click();
    await expect(gmPage.getByRole('button', { name: 'Share with players' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(async () => {
      const text = await readFile(join(own, 'shared', 'records.jsonl'), 'utf8');
      expect(text).toContain('Greyford Lantern');
    }).toPass({ timeout: 15_000 });
    await page.keyboard.press(`${mod}+f`);
    await page.keyboard.type('Greyford Lantern');
    await expect(page.getByTestId('pop').getByText('Greyford Lantern').first()).toBeVisible({
      timeout: 15_000,
    });
    await page.keyboard.press('Enter');
    // The record opens from search, which a busy runner can take a while over.
    await expect(page.getByTestId('shared-badge')).toContainText('Shared by your GM', {
      timeout: 15_000,
    });
    // Both sides say so: the player's compendium counts what the GM shares and can filter by
    // it, and the GM's tab says what players have now.
    await expect(page.getByTestId('shared-status')).toContainText('Your GM shares 1 record');
    await expect(
      page.getByRole('combobox', { name: 'Book' }).getByRole('option', {
        name: 'Shared in The Lantern at Greyford',
      }),
    ).toBeAttached();
    await gmPage.getByRole('tab', { name: 'Campaign', exact: true }).first().click();
    await openCampaignTab(gmPage, 'Shared sources');
    await expect(gmPage.getByRole('tab', { name: /^Shared sources/ })).toHaveText(
      'Shared sources (1)',
    );
    await expect(gmPage.getByTestId('shared-now')).toContainText(
      'Players at your table have 1 record from you now.',
    );
    await gmPage.getByRole('tab', { name: 'Compendium', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    // Export for players (ADR 0064): while the lantern is shared, the GM writes a player pack.
    // The native save dialog answers with a set path.
    await gm.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, packPath);
    const exported = (await gmPage.evaluate(
      'window.trifold.campaigns.exportForPlayers({ sourceIds: [], collectionIds: [] })',
    )) as { records: number } | null;
    expect(exported?.records).toBeGreaterThanOrEqual(1);

    // A player's own copy stands in for a shared one (ADR 0060). The GM shares the test file's
    // two books (ADR 0067); the player imports the same file; the shared copies step aside and
    // theirs answer.
    const FIXTURE = resolve(__dirname, '..', '..', '..', 'fixtures', 'compendium-sample.xml');
    const gmFile = (await gmPage.evaluate(
      `window.trifold.sources.importFile(${JSON.stringify(FIXTURE)})`,
    )) as { sourceId: string };
    const fileBooks = JSON.stringify([
      'system reference document 5 1',
      'system reference document 5 2 1',
    ]);
    expect(gmFile.sourceId).toBeTruthy();
    await gmPage.evaluate(
      `window.trifold.books.share(${fileBooks}, ${JSON.stringify(campaign.id)}, true)`,
    );
    const fireballFrom = async () =>
      (await page.evaluate(`window.trifold.compendium
        .search({ kind: 'spell', text: 'fireball' })
        .then((r) => r.rows.map((row) => row.sourceName))`)) as string[];
    await expect
      .poll(fireballFrom, { timeout: 15_000 })
      .toContain('Shared in The Lantern at Greyford');
    await page.evaluate(`window.trifold.sources.importFile(${JSON.stringify(FIXTURE)})`);
    await expect
      .poll(fireballFrom, { timeout: 15_000 })
      .not.toContain('Shared in The Lantern at Greyford');
    expect(await fireballFrom()).toContain('compendium-sample');
    await expect(page.getByTestId('shared-status')).toContainText('in your own books');
    await gmPage.evaluate(
      `window.trifold.books.share(${fileBooks}, ${JSON.stringify(campaign.id)}, false)`,
    );

    // Unshared, it leaves the player's Library at once.
    await gmPage.getByRole('button', { name: 'Share with players' }).click();
    await expect(async () => {
      expect(await readdir(own)).not.toContain('shared');
    }).toPass({ timeout: 15_000 });
    await expect(page.getByTestId('shared-status')).toHaveCount(0);

    // Send to your GM (ADR 0086): the player sends a homebrew item of their own from its page;
    // the GM reads it on Shared sources and accepts it as their homebrew, shared with the campaign.
    await page.evaluate(`(async () => {
      const [hit] = await window.trifold.compendium.suggest('Lantern', { limit: 20 });
      const copy = await window.trifold.homebrew.draft(hit.id);
      await window.trifold.homebrew.save({ ...copy, name: 'Wick of Sam', displayName: 'Wick of Sam' });
    })()`);
    await page.keyboard.press(`${mod}+f`);
    await page.keyboard.type('Wick of Sam');
    await expect(page.getByTestId('pop').getByText('Wick of Sam').first()).toBeVisible({
      timeout: 10_000,
    });
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Send to your GM' }).click();
    await expect(page.getByText('Sent to your GM')).toBeVisible();
    await gmPage.getByRole('tab', { name: 'Campaign', exact: true }).first().click();
    await openCampaignTab(gmPage, 'Shared sources');
    const sent = gmPage.getByTestId('sent-by-players');
    await expect(sent).toContainText('Wick of Sam', { timeout: 10_000 });
    await sent.getByRole('button', { name: 'Read Wick of Sam' }).click();
    await expect(sent.getByTestId('sent-record')).toBeVisible();
    await sent.getByRole('button', { name: 'Accept Wick of Sam' }).click();
    await expect(gmPage.getByTestId('sent-by-players')).toHaveCount(0);
    await expect(gmPage.getByRole('list', { name: 'Homebrew shared with players' })).toContainText(
      'Wick of Sam',
    );
    await gmPage.getByRole('tab', { name: 'Compendium', exact: true }).first().click();

    // Items in messages (ADR 0103): the player writes to the GM, who gives three flasks of oil
    // by name; Add to inventory puts them on the player's sheet. The player gives one back from
    // the sheet with Give to…, and it leaves the sheet once the GM takes it.
    await openDockTool(page, 'Messages');
    await page.getByText('Write to your GM').click();
    await page.getByRole('textbox', { name: 'Message' }).fill('Any supplies?');
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    const gmMessages = gmPage
      .getByTestId('dock')
      .getByRole('button', { name: 'Messages tool', exact: true });
    await expect(gmMessages.getByLabel('1 unread')).toBeVisible({ timeout: 10_000 });
    await openDockTool(gmPage, 'Messages');
    await gmPage.getByRole('list', { name: 'Conversations' }).getByRole('button').first().click();
    const gmThread = gmPage.locator('.talk-thread');
    await gmThread.getByRole('button', { name: 'Give an item' }).click();
    await gmThread.getByRole('searchbox', { name: 'Search for an item' }).fill('Lantern oil');
    await gmThread.getByRole('button', { name: 'Give “Lantern oil” by name' }).click();
    await gmThread.getByRole('spinbutton', { name: 'How many' }).fill('3');
    await gmThread.getByRole('button', { name: 'Send', exact: true }).click();
    const oil = page.locator('.talk-thread .talk-item').last();
    await expect(oil).toContainText('3 × Lantern oil', { timeout: 10_000 });
    await oil.getByRole('button', { name: 'Add to inventory' }).click();
    await expect(oil).toContainText('You took it', { timeout: 10_000 });
    await expect(gmThread.locator('.talk-item').last()).toContainText('Taken by');
    await page.getByRole('tab', { name: 'Sheets', exact: true }).click();
    const gear = page.getByTestId('sheet-view');
    await gear.getByRole('tab', { name: 'Equipment' }).click();
    await expect(gear.locator('.sh-gear')).toContainText('Lantern oil', { timeout: 10_000 });
    await expect(gear.locator('.sh-gear')).toContainText('×3');
    await gear.getByRole('button', { name: 'Give Lantern oil to…' }).click();
    await expect(page.getByText('pick a conversation')).toBeVisible();
    await page.getByRole('list', { name: 'Conversations' }).getByRole('button').first().click();
    await page.locator('.talk-thread').getByRole('button', { name: 'Send', exact: true }).click();
    const back = gmThread.locator('.talk-item').last();
    await expect(back).toContainText('Lantern oil', { timeout: 10_000 });
    await back.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(back).toContainText('You took it', { timeout: 10_000 });
    await expect(gear.locator('.sh-gear')).toContainText('×2', { timeout: 10_000 });
    // Back to each console's VTT tab for what follows.
    await gmPage.getByRole('tab', { name: 'VTT', exact: true }).click();
    await page.getByRole('tab', { name: 'VTT', exact: true }).click();

    // The claim is kept in the Library, and the GM sees the player as a device.
    await expect(async () => {
      const now = JSON.parse(
        await readFile(join(playerLibrary, 'joined', campaign.id, 'joined.json'), 'utf8'),
      ) as { deviceToken?: string; lastLiveAt: string | null };
      expect(now.deviceToken).toBeTruthy();
      expect(now.lastLiveAt).not.toBeNull();
    }).toPass({ timeout: 10_000 });
    await gmPage.getByRole('button', { name: 'Player devices', exact: true }).click();
    await expect(pop.getByText(/Sam/).first()).toBeVisible();
    await gmPage.keyboard.press('Escape');

    // Closing the campaign and opening it again lands straight on the character: no picking.
    await page.getByRole('button', { name: 'Campaign: The Lantern at Greyford' }).click();
    await page.getByRole('menuitem', { name: 'Close campaign' }).click();
    await expect(page.getByTestId('player-strip')).toHaveCount(0);
    await card.getByRole('button', { name: 'Open The Lantern at Greyford' }).click();
    await expect(table.locator('.pc-map')).toBeVisible({ timeout: 20_000 });
    await expect(table.getByRole('heading', { name: 'Pick your character' })).toHaveCount(0);
    // The note and the pinned roll are still there.
    await page.keyboard.press(`${mod}+n`);
    await expect(page.getByTestId('quick-note-row')).toHaveText(/The ferryman lied/);
    await page.keyboard.press(`${mod}+d`);
    await expect(dice.getByTestId('pinned-roll')).toContainText('Greatsword');
    await page.keyboard.press(`${mod}+d`);

    // The Library is a click away, and the table stays connected behind it.
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await expect(page.getByTestId('player-link')).toHaveText('At the table');

    // Brannoc's picture reached the table once: switching character and bringing him back gave
    // his card back, which has it already (ADR 0101).
    const gmLogs = join(gmLibrary, 'logs');
    let pictures = 0;
    for (const f of await readdir(gmLogs)) {
      pictures += (await readFile(join(gmLogs, f), 'utf8')).split('new picture for pc').length - 1;
    }
    expect(pictures).toBe(1);

    // The GM's Trifold goes away: the player keeps the map and their character as they last
    // saw them, to look at only.
    await gm.close();
    await card.getByRole('button', { name: 'Back to The Lantern at Greyford' }).click();
    await expect(page.getByTestId('player-link')).not.toHaveText('At the table', {
      timeout: 30_000,
    });
    await expect(table.getByText(/This is the map as you last saw it/)).toBeVisible();
    // Change address is offered while away, and refuses anything off the local network.
    await table.getByRole('button', { name: 'Change address' }).click();
    await table.getByRole('textbox', { name: 'Your GM’s table address' }).fill('example.com');
    await table.getByRole('button', { name: 'Connect' }).click();
    await expect(table.getByRole('alert')).toContainText('not an address on your local network');
    await table.getByRole('button', { name: 'Cancel' }).click();
    await expect(table.locator('.pc-map')).toBeVisible();
    const lastRow = page
      .getByTestId('my-characters')
      .getByTestId('my-character')
      .filter({ hasText: 'Brannoc Hale' });
    await expect(lastRow).toBeVisible();
    // Nothing to change at the table while away: only opening its sheet (ADR 0069), and what is
    // the player's: its sheet's pairing (ADR 0091) and taking it out of the campaign (ADR 0093).
    await expect(lastRow.getByRole('button')).toHaveCount(3);
    await expect(lastRow.getByRole('button').first()).toHaveAccessibleName(
      'Open Brannoc Hale’s sheet',
    );
    await expect(lastRow.getByRole('button').nth(1)).toHaveAccessibleName(
      'Remove Brannoc Hale from this campaign',
    );
    await expect(lastRow.getByRole('button').last()).toHaveText('Unlink');
    // Add a character works away from the table too (ADR 0093): it waits for the next connection.
    await page
      .getByTestId('my-characters')
      .getByRole('combobox', { name: 'Add a character' })
      .selectOption({ label: 'Orrin Vale' });
    await expect(page.getByTestId('waiting-character')).toContainText(
      'Orrin ValeJoins the table when you next connect.',
    );
    // After closing and opening the campaign it comes from main's cache, the picture included.
    await page.getByRole('button', { name: 'Campaign: The Lantern at Greyford' }).click();
    await page.getByRole('menuitem', { name: 'Close campaign' }).click();
    await card.getByRole('button', { name: 'Open The Lantern at Greyford' }).click();
    await expect(table.getByText(/This is the map as you last saw it/)).toBeVisible({
      timeout: 20_000,
    });
    await expect(mapImage).toBeAttached({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Library', exact: true }).click();

    // Leaving takes the folder with it.
    await card.getByRole('button', { name: 'Leave The Lantern at Greyford…' }).click();
    await card.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Playing' })).toHaveCount(0);

    // A player pack brings the campaign back without any table (ADR 0064): Join a campaign ›
    // Open a player pack, the name the GM will see, and the shared lantern is there again.
    await player.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, packPath);
    await page.getByRole('button', { name: 'Join a campaign' }).click();
    await page.getByRole('button', { name: 'Open a player pack…' }).click();
    const fromPack = page.getByTestId('join-from-pack');
    await expect(fromPack).toContainText('Join The Lantern at Greyford from a file');
    await fromPack.getByRole('textbox', { name: 'Your name at the table' }).fill('Sam');
    await fromPack.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Playing' })).toBeVisible({ timeout: 10_000 });
    await expect(async () => {
      const text = await readFile(join(own, 'shared', 'records.jsonl'), 'utf8');
      expect(text).toContain('Greyford Lantern');
    }).toPass({ timeout: 10_000 });
    expect(gmErrors).toEqual([]);
    expect(playerErrors).toEqual([]);
  } catch (err) {
    // A failure on CI keeps what both Trifolds' main processes logged.
    await keepLogs({ gmLibrary, gmData, playerLibrary, playerData }, { gm, player });
    throw err;
  } finally {
    await player?.close();
    // Already closed when the test got as far as the offline view.
    await gm.close().catch(() => undefined);
    await removeTemp(gmData, gmLibrary, playerData, playerLibrary, packPath);
  }
});

/** Opens a dock tool from its button, leaving it be when it is open already. */
async function openDockTool(page: Page, title: string): Promise<void> {
  const button = page
    .getByTestId('dock')
    .getByRole('button', { name: `${title} tool`, exact: true });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
}
