import { deflateSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { TrifoldBridge } from '@trifold/api';
import { keepLogs } from './keepLogs';
import { chooseGameMaster } from './firstRun';
import {
  collectRendererErrors,
  launchTrifold,
  tempDir,
  removeTemp,
  openCampaignTab,
  firstWindow,
  settledBox,
} from './launch';
import { tvOnPrimary } from './tv';

// Page-side callbacks in `evaluate` run in the renderer, where the preload exposes window.trifold.
declare const window: { trifold: TrifoldBridge };

const FIXTURE = resolve(__dirname, '..', '..', '..', 'fixtures', 'compendium-sample.xml');

/**
 * The end-to-end smoke test (DESIGN.md §10) against the real Electron app, in one long session
 * on a fresh Library: first-run files and the native index; importing the SRD fixture through
 * the API, a no-op re-import, search with filters, a stat block, a spell link and an edition
 * switch; a roll pill into the shared log; homebrew edit as a copy, save and delete; backups to the
 * Library and a second location with restore from file (ADR 0015); a campaign, an encounter
 * from the party and the fixture, and a fight with spell slots and rolled damage; the Dice
 * pop-up (ADR 0009); the player window, a title card sent from Scenes, the break screen from
 * the TV tab (ADR 0008) and a blank grid with the party placed; a scanned music folder and the
 * phone audio source (ADR 0007); campaign export and import; media served to the player; and
 * the on-close backup. Comments at each step say what that step proves.
 */
test('console, Library, import, search, stat block and player window all work end to end', async () => {
  const userData = await tempDir('trifold-userdata-');
  const library = await tempDir('trifold-library-');
  const away = await tempDir('trifold-backup-copy-');
  // Folders a step makes for itself, removed with the rest at the end.
  const scratch: string[] = [];
  const scratchDir = async (prefix: string) => {
    const dir = await tempDir(prefix);
    scratch.push(dir);
    return dir;
  };
  let backupsAfterClose: string[] = [];
  /** The newer version's character file as it is once the app has quit (audit smoke#6). */
  let newerAfterClose: string | undefined;
  let newerFile: string | undefined;

  // Without ELECTRON_RUN_AS_NODE, and against a packaged build when TRIFOLD_SMOKE_EXE names one
  // (see launch.ts).
  const app = await launchTrifold(userData, library);
  // Every window's console errors, the TV's too (audit smoke#9).
  const rendererErrors = collectRendererErrors(app);
  // The first launch on a fresh CI runner is the cold one (the binaries read and scanned for the
  // first time): on Windows its window has taken over the default 30 s to appear, and only in
  // this spec, the first. It gets longer, and the test with it.
  test.slow();

  try {
    const console_ = await firstWindow(app);
    /** Library nav rows, stage tabs and dock tool toggles, by their exact names. */
    const libNav = (name: string) =>
      console_
        .getByRole('navigation', { name: 'Library' })
        .getByRole('button', { name, exact: true });
    const tab = (name: string) => console_.getByRole('tab', { name, exact: true });
    const dockTool = (name: string) =>
      console_.getByTestId('dock').getByRole('button', { name: `${name} tool`, exact: true });
    const strip = console_.getByTestId('live-strip');

    // Nothing is open, so the window starts in the Library.
    await expect(console_.getByTestId('library')).toBeVisible();
    // A new Library asks Game master or Player first (ADR 0077); the game master's gets the sample.
    await chooseGameMaster(console_);
    await expect(console_).toHaveTitle('Trifold');

    // Library folder layout and settings file were created atomically on first run.
    const settings = JSON.parse(await readFile(join(library, 'library.json'), 'utf8'));
    expect(settings.schemaVersion).toBe(7);
    await expect(stat(join(library, 'sources'))).resolves.toBeTruthy();
    // A game master's new Library is given the bundled sample campaign once (ADR 0016, ADR 0077),
    // right after the first-run choice. A slow runner takes a while: the index is built first.
    await expect
      .poll(async () => JSON.parse(await readFile(join(library, 'library.json'), 'utf8')), {
        timeout: 30_000,
      })
      .toMatchObject({ role: 'gm', sampleCampaign: { added: true } });

    // The native SQLite index opened inside Electron.
    await libNav('Settings').click();
    await expect(console_.getByTestId('index-status')).toHaveText('Index: ok');
    await expect(console_.getByTestId('sample-campaign-status')).toHaveText(
      'The Lantern at Greyford is in this Library.',
    );

    // Import the SRD-only fixture through the API (no native dialog) and see it listed.
    const report = await console_.evaluate(
      (path) => window.trifold.sources.importFile(path),
      FIXTURE,
    );
    expect(report.status).toBe('imported');
    expect(report.counts.monster).toBe(8);
    expect(report.warnings).toEqual([]);
    await expect(
      stat(join(library, 'sources', report.sourceId, 'records.jsonl')),
    ).resolves.toBeTruthy();
    await libNav('Compendium').click();
    await console_.getByRole('button', { name: 'Sources', exact: true }).click();
    // Books first (ADR 0061). Turning one off takes its records out
    // of the compendium; Browse on the other shows only its records.
    const bookRows = console_.getByTestId('book-row');
    // Two named books, and the file's records that name none (classes carry no citation).
    await expect(bookRows).toHaveCount(3);
    await expect(bookRows.last()).toContainText('records that name no book');
    const book51 = bookRows.filter({ hasText: 'System Reference Document 5.1' });
    await book51.getByRole('button', { name: 'Star System Reference Document 5.1' }).click();
    await expect(
      book51.getByRole('button', { name: 'Star System Reference Document 5.1' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const book521 = bookRows.filter({ hasText: 'System Reference Document 5.2.1' });
    // The switch follows the saved setting, so it is clicked rather than checked.
    const on521 = book521.getByRole('checkbox', { name: 'System Reference Document 5.2.1 on' });
    await on521.click();
    await expect(book521).toHaveClass(/off/);
    await expect
      .poll(async () => JSON.parse(await readFile(join(library, 'library.json'), 'utf8')).books)
      .toMatchObject({
        'system reference document 5 1': { starred: true },
        'system reference document 5 2 1': { off: true },
      });
    await on521.click();
    await expect(book521).not.toHaveClass(/off/);
    // A starred book's copy answers first: starring the legacy book heads the Aboleth row with
    // its legacy copy. Unstarred again, the 2024 copy leads, as the steps below expect.
    const abolethEdition = () =>
      console_.evaluate(async () => {
        const found = await window.trifold.compendium.search({ kind: 'monster', text: 'aboleth' });
        return found.rows.find((r) => r.displayName === 'Aboleth')?.edition;
      });
    expect(await abolethEdition()).toBe('2014');
    await book51.getByRole('button', { name: 'Star System Reference Document 5.1' }).click();
    await expect(
      book51.getByRole('button', { name: 'Star System Reference Document 5.1' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(await abolethEdition()).toBe('2024');
    // Duplicates (ADR 0063): the Aboleth is in both of the file's books and in the SRD. The
    // Duplicates tab lists it; choosing the legacy book's copy makes that copy lead, and
    // Automatic hands it back to the usual order.
    await console_.getByRole('tab', { name: 'Duplicates' }).click();
    // The test file's Aboleth is the SRD's, reprinted: listed only with every duplicate shown.
    await console_.getByRole('combobox', { name: 'Copies' }).selectOption('all');
    await console_.getByRole('searchbox', { name: 'Search duplicates' }).fill('Aboleth');
    const abolethDup = console_.getByTestId('duplicate-row').filter({ hasText: 'Aboleth' });
    await expect(abolethDup).toHaveCount(1);
    await expect(abolethDup).toContainText('The same in');
    // The bundled SRD's copy is labelled SRD, whatever book the test file names.
    await expect(abolethDup.getByRole('radio', { name: /^SRD · 2024/ })).toHaveCount(1);
    await abolethDup
      .getByRole('radio', {
        name: /^System Reference Document 5\.1 \(compendium-sample\) · legacy/,
      })
      .click();
    await expect.poll(abolethEdition).toBe('2014');
    await abolethDup.getByRole('radio', { name: 'Automatic' }).click();
    await expect.poll(abolethEdition).toBe('2024');
    await console_.getByRole('tab', { name: 'Books' }).click();
    await book51.getByRole('button', { name: 'Browse System Reference Document 5.1' }).click();
    // Browse picks the book in the compendium's Book filter (ADR 0066).
    await expect(console_.getByRole('combobox', { name: 'Book' })).toHaveValue(
      'book:system reference document 5 1',
    );
    await console_.getByRole('combobox', { name: 'Book' }).selectOption({ label: 'Every book' });
    await console_.getByRole('button', { name: 'Sources', exact: true }).click();
    await console_.getByRole('tab', { name: /^Files/ }).click();
    const importedRow = console_.getByTestId('source-row').filter({ hasText: 'compendium-sample' });
    await expect(importedRow).toHaveCount(1);
    // Only the DM's own records export as XML (ADR 0098), never an imported file.
    await expect(importedRow.getByRole('button', { name: /^Export .* as XML$/ })).toHaveCount(0);

    // A manual backup lands in Library/backups (the daily one may already be there).
    // The first-run daily backup (which carries the sample campaign's maps) has to finish first:
    // while one runs, Back up now answers with that backup instead of starting another.
    await expect
      .poll(
        async () =>
          (await readdir(join(library, 'backups')).catch(() => [] as string[])).some((n) =>
            n.endsWith('.zip'),
          ),
        { timeout: 30_000 },
      )
      .toBe(true);
    await libNav('Settings').click();
    await console_.getByRole('button', { name: 'Back up now' }).click();
    await expect(console_.getByTestId('backup-row').filter({ hasText: 'manual' })).toHaveCount(1);

    // A second location (ADR 0015): the next backup is also copied to the folder the DM picks,
    // and Restore from file takes that copy back. The native pickers answer with a set path.
    const pickNext = (path: string) =>
      app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
      }, path);
    await pickNext(away);
    await console_.getByRole('button', { name: 'Choose folder…' }).click();
    await expect(console_.getByTestId('backup-copy-target')).toContainText('Trifold backups');
    await console_.getByRole('button', { name: 'Back up now' }).click();
    await expect(console_.getByTestId('backup-copy-status')).toContainText('Last copied');
    const copies = join(away, 'Trifold backups', basename(library));
    const [copied] = await readdir(copies);
    expect(copied).toMatch(/\.zip$/);
    await pickNext(join(copies, copied!));
    await console_.getByRole('button', { name: 'Restore from file…' }).click();
    await expect(console_.getByTestId('backup-file-picked')).toContainText('1 imported source');
    await console_.getByRole('button', { name: 'Restore', exact: true }).click();
    // Restore writes a safety zip, unpacks and reindexes; slow Windows runners need longer than
    // the default five seconds for that.
    await expect(console_.getByText(/A copy of the previous state was saved first/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(console_.getByTestId('index-status')).toHaveText('Index: ok');
    // The page opens on the browser again.
    await libNav('Compendium').click();

    // A second import of the same file is a no-op by hash.
    const again = await console_.evaluate(
      (path) => window.trifold.sources.importFile(path),
      FIXTURE,
    );
    expect(again.status).toBe('unchanged');

    // Search with FTS and filters, open a stat block, follow a spell link, switch editions.
    // The Book filter lists books, not files (ADR 0066): the test file's SRD 5.1 book holds
    // four monsters. Every book again, its 2024 and legacy Aboleth collapse to one row (§7.2).
    const bookFilter = console_.getByRole('combobox', { name: 'Book' });
    await bookFilter.selectOption({ label: 'System Reference Document 5.1' });
    await expect(console_.getByRole('listbox', { name: 'Results' })).toContainText('4 results');
    // The bundled SRD is not a book of the file: it is picked by name.
    await expect(bookFilter.getByRole('option', { name: /^SRD/ }).first()).toBeAttached();
    await bookFilter.selectOption({ label: 'Every book' });
    await console_.getByLabel('Search', { exact: true }).fill('abol');
    const abolethRow = console_.getByRole('option', { name: /Aboleth/ });
    await expect(abolethRow).toHaveCount(1);
    // One source pill, 2024 ahead of legacy inside one source, and a "+" for the other (ADR 0027).
    await expect(abolethRow).toContainText('compendium-sample');
    await expect(abolethRow).not.toContainText('legacy');
    await expect(abolethRow.getByTestId('more-versions')).toHaveCount(1);
    // 2024 only: the legacy copies drop out; the SRD's 2024 copy is still another version.
    await console_.getByLabel('Edition', { exact: true }).selectOption('2024');
    await expect(abolethRow).toHaveCount(1);
    await expect(abolethRow.getByTestId('more-versions')).not.toHaveAttribute('title', /legacy/i);
    await abolethRow.click();
    await expect(console_.getByRole('heading', { name: 'Aboleth' })).toBeVisible();
    await expect(console_.getByRole('combobox', { name: 'Switch edition' })).toContainText(
      'Legacy',
    );
    // Roll pills work outside a fight: the attack lands in the shared log and the tray total.
    await console_
      .getByRole('button', { name: /^\+9 · 2d6\+5/ })
      .first()
      .click();
    await expect(console_.getByTestId('detail-last-roll')).toContainText('Tentacle');
    const versions = console_.getByRole('combobox', { name: 'Switch edition' });
    const legacyId = await versions
      .locator('option', { hasText: /^Legacy/ })
      .first()
      .getAttribute('value');
    await versions.selectOption(legacyId!);
    await expect(console_.getByRole('heading', { name: 'Legendary actions' })).toBeVisible();

    // Homebrew (DESIGN.md §6.2, ADR 0035): Edit a stock record as a copy, Save then Confirm in the
    // Save step (no campaign is open yet, so it goes to the compendium), see the diff, delete.
    await console_.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = console_.getByTestId('monster-editor');
    await expect(editor).toBeVisible();
    await editor.getByLabel('Name', { exact: true }).fill('Aboleth Elder');
    await editor.getByLabel('Challenge rating', { exact: true }).selectOption('12');
    await editor.getByRole('button', { name: 'Save', exact: true }).first().click();
    await expect(editor.getByRole('heading', { name: 'Save Aboleth Elder' })).toBeVisible();
    await editor.getByRole('button', { name: 'Confirm' }).click();
    await expect(console_.getByRole('heading', { name: 'Aboleth Elder' })).toBeVisible();
    await console_.getByRole('button', { name: 'Changes from original' }).click();
    await expect(console_.getByTestId('record-diff')).toContainText('Aboleth Elder');
    await expect(console_.getByTestId('record-diff')).toContainText('12');
    // The homebrew as compendium XML (ADR 0098), through main and the save dialog.
    const xmlOut = join(await scratchDir('trifold-xml-'), 'homebrew.xml');
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, xmlOut);
    const written = (await console_.evaluate("window.trifold.sources.exportXml('homebrew')")) as {
      path: string;
    } | null;
    expect(written?.path).toBe(xmlOut);
    const xml = await readFile(xmlOut, 'utf8');
    expect(xml).toContain('<compendium version="5" auto_indent="NO">');
    expect(xml).toMatch(/<name>Aboleth Elder( \[5\.5e\])?<\/name>/);
    expect(xml).toContain('Source: Trifold Homebrew');
    await console_.getByRole('button', { name: 'Delete Aboleth Elder' }).click();
    await console_.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(console_.getByRole('heading', { name: 'Aboleth Elder' })).toHaveCount(0);

    await console_.getByLabel('Search', { exact: true }).fill('');
    await console_.getByLabel('Edition', { exact: true }).selectOption('all');
    // The test file's Mage, from its SRD 5.1 book: its spells link to records.
    await bookFilter.selectOption({ label: 'System Reference Document 5.1' });
    await console_.getByRole('option', { name: /^Mage/ }).click();
    await console_.getByRole('button', { name: 'Fireball' }).click();
    await expect(console_.getByRole('heading', { name: 'Fireball' })).toBeVisible();
    await expect(console_.getByText('Level 3 Evocation')).toBeVisible();
    await console_.getByRole('button', { name: 'Back to Mage' }).click();
    await expect(console_.getByRole('heading', { name: 'Mage' })).toBeVisible();

    // Conditions come with the bundled SRD snapshot (DESIGN.md §7.3): a Conditions kind with
    // one record per edition whose bulleted text renders as a list.
    await bookFilter.selectOption({ label: 'Every book' });
    await console_.getByRole('tab', { name: 'Conditions', exact: true }).click();
    await console_.getByRole('option', { name: /^Blinded/ }).click();
    await expect(console_.getByRole('heading', { name: 'Blinded' })).toBeVisible();
    await expect(console_.getByRole('combobox', { name: 'Switch edition' })).toContainText(
      'Legacy',
    );
    await expect(console_.getByRole('listitem').first()).toBeVisible();

    // Rules come with it too (ADR 0041): the SRD's rules chapters, one record per rule with its
    // section, the text rendered as markdown (Cover has a table in both editions).
    await console_.getByRole('tab', { name: 'Rules', exact: true }).click();
    await console_.getByLabel('Search', { exact: true }).fill('cover');
    await console_
      .getByRole('option', { name: /^Cover/ })
      .first()
      .click();
    await expect(console_.getByRole('heading', { name: 'Cover' })).toBeVisible();
    await expect(console_.getByTestId('markdown-view')).toContainText(/three-quarters cover/i);
    await console_.getByLabel('Search', { exact: true }).fill('');

    // Creature art (ADR 0033): Add from folder matches a file to the creature it is named after,
    // fits it to 512 px as PNG in art/, and it shows in Images and on the compendium page.
    const artDir = await scratchDir('trifold-art-');
    await writeFile(join(artDir, 'Goblin_Warrior.png'), solidPng(1024, 768));
    await writeFile(join(artDir, 'not-a-creature.png'), solidPng(8, 8));
    await libNav('Images').click();
    await expect(console_.getByTestId('images-row').first()).toBeVisible();
    await pickNext(artDir);
    await console_.getByRole('button', { name: 'Add from folder…' }).click();
    const preview = console_.getByRole('group', { name: 'Add from folder' });
    await expect(preview).toContainText('1 match · 1 not matched');
    await preview.getByRole('button', { name: 'Add 1' }).click();
    await expect(preview).toHaveCount(0);
    const fitted = await readFile(join(library, 'art', 'monster', 'goblin warrior.png'));
    expect([fitted.readUInt32BE(16), fitted.readUInt32BE(20)]).toEqual([512, 384]);
    await console_.getByLabel('Find by name').fill('goblin warrior');
    await expect(
      console_
        .getByTestId('images-row')
        .filter({ hasText: 'Goblin Warrior' })
        .first()
        .getByTestId('art-thumb'),
    ).toBeVisible();
    await libNav('Compendium').click();
    await console_.getByRole('tab', { name: 'Monsters', exact: true }).click();

    // The search budget (DESIGN.md §9) is what a DM typing sees, so it is checked on the fastest
    // of five runs: one cold or descheduled query on a shared CI machine is not a regression,
    // while a slower query fails every run.
    const timings = await console_.evaluate(async (id) => {
      const out = [];
      for (let i = 0; i < 5; i++) {
        out.push(
          await window.trifold.compendium.search({
            kind: 'monster',
            text: 'dragon',
            sourceIds: [id],
          }),
        );
      }
      return out;
    }, report.sourceId);
    expect(timings.map((t) => t.total)).toEqual([1, 1, 1, 1, 1]);
    expect(Math.min(...timings.map((t) => t.tookMs))).toBeLessThan(50);

    // Campaign: create one in the Library; opening it enters the console with its tabs. The
    // sample campaign is already listed.
    await libNav('Campaigns').click();
    await expect(console_.getByText('The Lantern at Greyford').first()).toBeVisible();
    // The update check (ADR 0034) is off until asked; No thanks answers for good and nothing is
    // sent. The smoke test never turns it on.
    const updatePrompt = console_.getByRole('region', { name: 'Check for updates' });
    await expect(updatePrompt).toBeVisible();
    await updatePrompt.getByRole('button', { name: 'No thanks' }).click();
    await expect(updatePrompt).toBeHidden();
    await console_.getByRole('button', { name: 'Create campaign' }).click();
    await console_.getByRole('radio', { name: 'Blank campaign' }).check();
    await console_.getByLabel('New campaign name').fill('Smoke Campaign');
    // Player Character Content (ADR 0086): the default is picked.
    await console_.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(console_.getByRole('heading', { name: 'Smoke Campaign' })).toBeVisible();
    await expect(tab('Campaign')).toHaveAttribute('aria-selected', 'true');
    await expect(strip).toBeVisible();
    // Collections (ADR 0062): a campaign that uses a collection sees only its books from the
    // imported files, read through the real index; the SRD still answers. Then it is undone.
    const usedBooks = await console_.evaluate(async (sourceId) => {
      const open = (await window.trifold.campaigns.current())!.campaign.id;
      const count = async (kind: 'monster' | 'spell', sources?: string[]) =>
        (
          await window.trifold.compendium.search({
            kind,
            ...(sources ? { sourceIds: sources } : {}),
          })
        ).total;
      const before = await count('monster', [sourceId]);
      const srdBefore = await count('spell', ['srd-2024']);
      const settings = await window.trifold.library.updateSettings({
        collections: [
          {
            id: 'K1',
            name: 'Only 5.2.1',
            bookKeys: ['system reference document 5 2 1'],
            campaignIds: [open],
          },
        ],
      });
      const after = await count('monster', [sourceId]);
      const srdAfter = await count('spell', ['srd-2024']);
      await window.trifold.library.updateSettings({ collections: [] });
      const restored = await count('monster', [sourceId]);
      return { before, after, restored, srdBefore, srdAfter, saved: settings.collections.length };
    }, report.sourceId);
    expect(usedBooks.saved).toBe(1);
    expect(usedBooks.after).toBeGreaterThan(0);
    expect(usedBooks.after).toBeLessThan(usedBooks.before);
    expect(usedBooks.restored).toBe(usedBooks.before);
    expect(usedBooks.srdAfter).toBe(usedBooks.srdBefore);
    // Party: New PC card, the required three plus the optional sections, Save and add another
    // for the second card, then Save.
    const party = [
      { name: 'Thora', player: 'Sam', cls: 'Fighter', hp: '44', ac: '18', init: '1', pp: '12' },
      { name: 'Zed', player: 'Kim', cls: 'Wizard', hp: '28', ac: '12', init: '2', pp: '10' },
    ];
    await console_.getByRole('button', { name: 'Add PC' }).click();
    await console_.getByRole('menuitem', { name: 'Start blank' }).click();
    for (const [i, pc] of party.entries()) {
      const form = console_.getByRole('form', { name: 'New PC card' });
      // The blank form replaces the saved one only once the save lands.
      await expect(form.getByLabel('Name', { exact: true })).toHaveValue('');
      await form.getByLabel('Name', { exact: true }).fill(pc.name);
      await form.getByLabel('Max HP', { exact: true }).fill(pc.hp);
      await form.getByLabel('AC', { exact: true }).fill(pc.ac);
      await form.getByLabel('Basics, optional').click();
      await form.getByLabel('Player', { exact: true }).fill(pc.player);
      await form.getByLabel('Class', { exact: true }).fill(pc.cls);
      await form.getByLabel('Level', { exact: true }).fill('5');
      await form.getByLabel('Initiative bonus', { exact: true }).fill(pc.init);
      await form.getByLabel('Senses, optional').click();
      await form.getByLabel('Passive Perception', { exact: true }).fill(pc.pp);
      const last = i === party.length - 1;
      await form
        .getByRole('button', { name: last ? 'Save' : 'Save and add another', exact: true })
        .click();
    }
    await expect(console_.getByTestId('pc-row')).toHaveCount(2);
    await expect(console_.getByTestId('pc-row').filter({ hasText: 'Thora' })).toContainText(
      'Sam · Fighter 5 · AC 18 · Init +1 · PP 12',
    );
    // HP between fights (ADR 0055): its own button, which opens the editor under the row.
    await expect(console_.getByRole('button', { name: "Change Thora's HP" })).toHaveText(
      'HP 44/44',
    );

    // NPCs: a name is all a new NPC needs.
    await openCampaignTab(console_, 'NPCs');
    // One Add NPC (ADR 0037): blank, another campaign's NPC or a compendium creature.
    await console_.getByRole('button', { name: 'Add NPC' }).click();
    await console_.getByRole('menuitem', { name: 'Start blank' }).click();
    await console_
      .getByRole('form', { name: 'New NPC' })
      .getByLabel('Name', { exact: true })
      .fill('Pell Marsh');
    await console_.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(console_.getByTestId('npc-row')).toHaveCount(1);

    // One pencil edits the NPC and its stat block (ADR 0039): link one, rename and scale it
    // there, and Save copies it into this campaign; the fixture's goblin stays as it was.
    await console_.getByRole('button', { name: 'Edit Pell Marsh' }).click();
    const npcForm = console_.getByRole('form', { name: 'Edit Pell Marsh' });
    await npcForm.getByLabel('Stat block, optional').click();
    await npcForm.getByLabel('Find a stat block').fill('goblin warrior');
    await npcForm
      .getByRole('button', { name: /^Use Goblin Warrior/ })
      .first()
      .click();
    const npcBlock = npcForm.getByTestId('npc-statblock-editor');
    await expect(npcForm.getByTestId('statblock-home-note')).toContainText('make a copy');
    await npcBlock.getByLabel('Stat block name').fill('Marsh Goblin');
    await npcBlock.getByRole('button', { name: 'One CR higher' }).click();
    await npcBlock.getByRole('button', { name: /^Apply CR/ }).click();
    await console_.getByRole('button', { name: 'Save', exact: true }).click();
    const pell = console_.getByTestId('npc-row').filter({ hasText: 'Pell Marsh' });
    await expect(pell).toContainText('This campaign');
    await pell.getByRole('button', { name: 'Stat block for Pell Marsh' }).click();
    await expect(console_.getByTestId('scaled-tag')).toBeVisible();
    await pell.getByRole('button', { name: 'Stat block for Pell Marsh' }).click();
    await openCampaignTab(console_, 'Party');
    await expect(
      stat(join(library, 'campaigns', 'smoke-campaign', 'campaign.json')),
    ).resolves.toBeTruthy();

    // Encounter: party plus three goblins from the fixture, budget shown, then combat.
    await tab('Encounters').click();
    await console_.getByRole('button', { name: 'New encounter' }).click();
    await console_.getByRole('button', { name: 'Add all PCs' }).click();
    await console_.getByLabel('Add creature').fill('goblin warrior');
    const creatureResults = console_.getByRole('listbox', { name: 'Creature results' });
    await creatureResults
      .getByRole('option', { name: /Goblin Warrior/ })
      .first()
      .click();
    await expect(console_.getByTestId('template-row')).toHaveCount(3);
    await console_
      .getByTestId('template-row')
      .filter({ hasText: 'Goblin Warrior' })
      .locator('input[type="number"]')
      .fill('3');
    await expect(console_.getByTestId('difficulty')).toContainText('150 XP');

    // Quick scale (ADR 0038 §7): the band follows the pick before Apply; Apply saves a same-named
    // scaled copy in this campaign, and scaling back returns the row to the original goblin.
    const goblinRow = console_.getByTestId('template-row').filter({ hasText: 'Goblin Warrior' });
    const quickScale = async (cr: string) => {
      await console_.getByRole('button', { name: 'Scale', exact: true }).click();
      await console_.getByRole('combobox', { name: /^New CR for Goblin Warrior/ }).selectOption(cr);
      await console_.getByRole('button', { name: 'Apply 1 change' }).click();
      await expect(console_.getByRole('group', { name: 'Scale the creatures' })).toHaveCount(0);
    };
    await quickScale('1');
    await expect(goblinRow).toContainText('CR 1 · 200 XP');
    await expect(goblinRow).toContainText('Goblin Warrior');
    await expect(console_.getByTestId('difficulty')).toContainText('600 XP');
    await quickScale('1/4');
    await expect(goblinRow).toContainText('CR 1/4 · 50 XP');
    await console_.getByLabel('Add creature').fill('mage');
    // The fixture's 2014 Mage carries <slots>; the bundled 2024 one describes spells in text.
    // The picker lists every record (no edition collapse), so the sample's own Mage is reachable.
    await creatureResults
      .getByRole('option', { name: /^Mage/ })
      .filter({ hasText: 'compendium-sample' })
      .first()
      .click();
    await expect(console_.getByTestId('template-row')).toHaveCount(4);
    await console_.getByRole('button', { name: 'Start combat' }).click();
    await expect(console_.getByRole('heading', { name: /Set initiative/ })).toBeVisible();
    await expect(console_.getByTestId('combatant-row')).toHaveCount(6);
    await console_.getByRole('button', { name: /Roll remaining/ }).click();

    // A row click opens its drawer, or folds it when that row is already open (rolled initiative
    // decides who starts selected), so click again if the drawer is not the one wanted.
    const openRow = async (name: string) => {
      await console_.getByTestId('combatant-row').filter({ hasText: name }).click();
      const drawer = console_.getByRole('region', { name: `${name} controls` });
      if (!(await drawer.isVisible())) {
        await console_.getByTestId('combatant-row').filter({ hasText: name }).click();
      }
      await expect(drawer).toBeVisible();
    };

    // The Mage's slot tracker: one pip per slot, click to spend.
    await openRow('Mage');
    const tracker = console_.getByTestId('slot-tracker');
    await expect(tracker).toBeVisible();
    await expect(tracker.getByRole('button', { name: 'Spend level 1 slot' })).toHaveCount(4);
    await tracker.getByRole('button', { name: 'Spend level 1 slot' }).first().click();
    await expect(tracker.getByRole('button', { name: 'Spend level 1 slot' })).toHaveCount(3);
    await expect(tracker.getByRole('button', { name: 'Restore level 1 slot' })).toHaveCount(1);
    await console_.getByRole('button', { name: 'Begin' }).click();
    await expect(console_.getByRole('heading', { name: /Round 1/ })).toBeVisible();

    await openRow('Goblin Warrior 1');
    await console_
      .getByRole('button', { name: /1d6\+2 slashing/ })
      .first()
      .click();
    await expect(console_.getByRole('list', { name: 'Combat log' })).toContainText('Scimitar');
    // The rolled damage opens the pop-up; the DM picks who takes it, full or half each.
    const damagePopup = console_.getByRole('dialog', { name: /Goblin Warrior 1 — Scimitar/ });
    await expect(damagePopup).toBeVisible();
    await damagePopup.getByRole('button', { name: 'Full damage to Thora' }).click();
    await damagePopup.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(damagePopup).toHaveCount(0);
    await expect(console_.getByRole('list', { name: 'Combat log' })).toContainText(
      'applied to Thora',
    );
    await console_.getByLabel('Amount').fill('4');
    await console_.getByRole('button', { name: 'Damage', exact: true }).click();
    await expect(
      console_.getByTestId('combatant-row').filter({ hasText: 'Goblin Warrior 1' }),
    ).toContainText('/');
    await console_.getByRole('button', { name: 'Next turn (N)' }).click();
    await expect(console_.getByRole('list', { name: 'Combat log' })).toContainText("'s turn");
    await console_.getByRole('button', { name: 'End combat' }).click();
    await tab('Encounters').click();
    await expect(console_.getByTestId('encounter-row')).toContainText('fought 1×');

    // Global search (ADR 0017): Ctrl+F reaches the field whatever the window width (under
    // 960 px it sits inside the pop-up), a PC is found by name and Enter lands on their row in
    // the Campaign tab; a creature from the fixture is found through the index and opens its
    // stat block in the Compendium tab.
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    const searchField = console_.getByRole('combobox', {
      name: 'Search the campaign and compendium',
    });
    await expect(searchField).toBeFocused();
    await searchField.fill('thora');
    const searchResults = console_.getByTestId('search-results');
    await expect(searchResults.getByRole('group', { name: 'Party' })).toContainText('Thora');
    await console_.keyboard.press('Enter');
    await expect(searchResults).toHaveCount(0);
    await expect(tab('Campaign')).toHaveAttribute('aria-selected', 'true');
    await expect(console_.getByTestId('pc-row').filter({ hasText: 'Thora' })).toBeVisible();
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await searchField.fill('goblin war');
    const compendiumHits = searchResults.getByRole('group', { name: 'Compendium', exact: true });
    await expect(compendiumHits).toContainText('Goblin Warrior');
    await compendiumHits.getByRole('option', { name: /Goblin Warrior/ }).click();
    await expect(tab('Compendium')).toHaveAttribute('aria-selected', 'true');
    await expect(console_.getByRole('heading', { name: 'Goblin Warrior' })).toBeVisible();
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await console_.keyboard.press('Escape');
    await expect(searchField).toHaveValue('');

    // Quick notes (ADR 0018): Ctrl+N opens the tool wherever the dock is (a flyout on narrow CI
    // screens), Save waits for a title, the note lands on disk in a Quick Notes folder made for
    // it, and the Notes panel shows it there; the current tab does not change.
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+n' : 'Control+n');
    const quickTitle = console_.getByRole('textbox', { name: 'Quick note title' });
    await expect(quickTitle).toBeFocused();
    const quickSave = console_.getByRole('button', { name: 'Save', exact: true });
    await expect(quickSave).toBeDisabled();
    await quickTitle.fill('Guard took the bribe');
    // Typed key by key: the body is a rich-text editor, which takes a `fill` in a moment later,
    // and a slow runner could click Save first and keep an empty body.
    const quickBody = console_.getByTestId('quick-capture').getByRole('textbox', { name: 'Body' });
    await quickBody.click();
    await quickBody.pressSequentially('He owes the party a favour.');
    await quickSave.click();
    await expect(tab('Compendium')).toHaveAttribute('aria-selected', 'true');
    const notesDir = join(library, 'campaigns', 'smoke-campaign', 'notes');
    await expect
      .poll(async () => {
        // Only finished files: an atomic write's .tmp can vanish between readdir and read.
        const files = (await readdir(notesDir).catch(() => [] as string[])).filter((f) =>
          f.endsWith('.json'),
        );
        const all = await Promise.all(
          files.map(async (f) => JSON.parse(await readFile(join(notesDir, f), 'utf8'))),
        );
        const folder = all.find((n) => n.role === 'quickNotes');
        const note = all.find((n) => n.title === 'Guard took the bribe');
        return note && note.parentId === folder?.id
          ? { folder: folder?.title, body: String(note.body) }
          : null;
      })
      .toEqual({ folder: 'Quick Notes', body: expect.stringContaining('owes the party') });
    await tab('Campaign').click();
    await openCampaignTab(console_, 'Notes');
    // Folders start open, so the note shows under it. (Clicking the folder would select it, and
    // a Campaign panel under 640 px, as on CI screens, then shows the folder instead of the tree.)
    await expect(console_.getByRole('treeitem', { name: 'Quick Notes' })).toBeVisible();
    await expect(console_.getByRole('treeitem', { name: 'Guard took the bribe' })).toBeVisible();

    // Global search finds a phrase inside a note body (ADR 0017) and opens the note at it.
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await searchField.fill('owes the party');
    const mentioned = searchResults.getByRole('group', { name: 'Mentioned in' });
    await expect(mentioned).toContainText('Guard took the bribe');
    await expect(mentioned.locator('mark')).toHaveText('owes the party');
    await console_.keyboard.press('Enter');
    await expect(console_.getByTestId('note-pane').getByLabel('Title')).toHaveValue(
      'Guard took the bribe',
    );
    await expect(console_.getByLabel('Find in notes')).toHaveValue('owes the party');

    // Pictures in notes (DESIGN.md §6.3): Insert picture copies one into the campaign's images,
    // shrunk to 2048 px on its long edge; the note keeps its path and shows it.
    const pictureDir = await scratchDir('trifold-picture-');
    await writeFile(join(pictureDir, 'Harbour map.png'), solidPng(3000, 1000));
    await pickNext(join(pictureDir, 'Harbour map.png'));
    const notePane = console_.getByTestId('note-pane');
    await notePane.getByRole('button', { name: 'Insert picture' }).click();
    const inserted = notePane.getByRole('img', { name: 'Harbour map' });
    await expect(inserted).toBeVisible();
    await expect
      .poll(() =>
        inserted.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth),
      )
      .toBe(2048);
    await expect
      .poll(async () => {
        const files = (await readdir(notesDir)).filter((f) => f.endsWith('.json'));
        for (const f of files) {
          const note = JSON.parse(await readFile(join(notesDir, f), 'utf8'));
          const m = /!\[Harbour map\]\((images\/[0-9A-Z]+\.jpg)\)/.exec(String(note.body));
          if (note.title === 'Guard took the bribe' && m) return m[1];
        }
        return null;
      })
      .toMatch(/^images\//);

    // Compendium text (ADR 0017): a phrase from a stat block finds the record through the index.
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await searchField.fill('mucous cloud');
    const recordText = searchResults.getByRole('group', { name: 'Compendium text' });
    await expect(recordText).toContainText('Aboleth');
    await expect(recordText.locator('mark').first()).toHaveText(/mucous cloud/i);
    await recordText.getByRole('option').first().click();
    await expect(tab('Compendium')).toHaveAttribute('aria-selected', 'true');
    await expect(console_.getByRole('heading', { name: 'Aboleth' })).toBeVisible();

    // The strip's Dice button opens the shared pool at every window width. (Below 1180 px the
    // strip hides its own dice chips, and CI screens are narrower than that, so roll here.)
    await strip.getByRole('button', { name: 'Dice', exact: true }).click();
    const dice = console_.getByRole('dialog', { name: 'Dice' });
    await dice.getByRole('button', { name: 'Add d6', exact: true }).click();
    await dice.getByRole('button', { name: 'Add d6', exact: true }).click();
    await dice.getByRole('button', { name: 'Roll the pool', exact: true }).click();
    await expect(dice.getByRole('list', { name: 'Roll log' })).toContainText('2d6');
    await console_.keyboard.press('Escape');
    await expect(console_.getByRole('dialog', { name: 'Dice' })).toHaveCount(0);

    // Go live from the strip (ADR 0046): the TV opens on the display chosen in Settings; the
    // Scenes tool then sets a title card active through main.
    await tvOnPrimary(console_);
    const playerPromise = app.waitForEvent('window');
    await strip.getByRole('button', { name: 'Go live (tray)' }).click();
    const player = await playerPromise;
    await expect(player).toHaveTitle('Trifold player');
    await expect(player.getByTestId('player-blackout')).toBeVisible();

    // A fresh campaign's dock opens with Scenes showing (ADR 0009), so its form is ready.
    await expect(dockTool('Scenes')).toHaveAttribute('aria-pressed', 'true');
    await console_.getByLabel('New scene title').fill('The Sunken Keep');
    await console_.getByRole('button', { name: 'New title card' }).click();
    await expect(console_.getByTestId('scene-row')).toHaveCount(1);
    // Click selects; Enter sends (nothing goes live by accident).
    await console_.getByTestId('scene-row').click();
    // The click's selection has drawn, and the live scene, set by the same store, has not
    // changed with it (audit smoke#6: the TV alone could pass before a stray send arrived).
    await expect(console_.getByTestId('scene-row')).toHaveAttribute('aria-selected', 'true');
    await expect(console_.getByTestId('live-status')).not.toContainText('The Sunken Keep');
    await expect(player.getByRole('heading', { name: 'The Sunken Keep' })).toHaveCount(0);
    await console_.getByTestId('scene-row').press('Enter');
    await expect(player.getByRole('heading', { name: 'The Sunken Keep' })).toBeVisible();
    await expect(console_.getByTestId('live-status')).toHaveText('Live: The Sunken Keep');
    // The break screen is shown from the TV tab (ADR 0008); the strip only mirrors one-tap actions.
    await tab('VTT').click();
    await console_.getByRole('button', { name: 'Break…' }).click();
    await console_.getByLabel('Break title').fill('Snacks');
    await console_.getByRole('button', { name: 'Show break screen' }).click();
    await expect(player.getByTestId('break-screen')).toContainText('Snacks');
    await console_.getByRole('button', { name: 'End break' }).click();
    await expect(player.getByTestId('break-screen')).toHaveCount(0);
    await strip.getByRole('button', { name: 'Blackout' }).click();
    await expect(player.getByTestId('player-blackout')).toBeVisible();

    // A blank grid goes live, the party lands where the DM clicks, and the TV mirrors it.
    // The TV tab's empty state offers the same button while hidden; use the Scenes tool's.
    await console_.getByTestId('dock').getByRole('button', { name: 'New blank grid' }).click();
    const gridRow = console_.getByTestId('scene-row').filter({ hasText: 'Blank grid' });
    await expect(gridRow).toHaveAttribute('aria-selected', 'true');
    await expect(tab('VTT')).toHaveAttribute('aria-selected', 'true');
    await gridRow.press('Enter');
    await expect(player.getByTestId('map-layer')).toBeVisible();
    await console_.getByRole('button', { name: 'Add player characters' }).click();
    await console_.getByRole('button', { name: 'Place whole party' }).click();
    const canvas = console_.getByTestId('map-canvas');
    // Read once it has settled, and again once a toolbar has opened (audit smoke#10).
    let box = await settledBox(canvas);
    await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(console_.getByTestId('console-token')).toHaveCount(2);
    await expect(player.getByTestId('player-token')).toHaveCount(2);
    await expect(player.getByTestId('map-layer')).toContainText('Thora');

    // Fog of war (ADR 0029): fog on hides the party from the TV until the DM reveals where they
    // stand; tokens under fog never reach the player window. Hide all, then undo.
    await console_.getByRole('button', { name: 'Fog of war' }).click();
    const fogTools = console_.getByRole('toolbar', { name: 'Fog tools' });
    await fogTools.getByRole('checkbox', { name: 'Fog on' }).check();
    await expect(player.getByTestId('fog')).toBeVisible();
    await expect(player.getByTestId('player-token')).toHaveCount(0);
    box = await settledBox(canvas);
    let mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await console_.mouse.move(mid.x - 80, mid.y - 80);
    await console_.mouse.down();
    await console_.mouse.move(mid.x + 80, mid.y + 80, { steps: 5 });
    await console_.mouse.up();
    await expect(player.getByTestId('player-token')).toHaveCount(2);
    await fogTools.getByRole('button', { name: 'Hide all' }).click();
    await expect(player.getByTestId('player-token')).toHaveCount(0);
    await console_.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect(player.getByTestId('player-token')).toHaveCount(2);
    await fogTools.getByRole('checkbox', { name: 'Fog on' }).uncheck();
    await expect(player.getByTestId('fog')).toHaveCount(0);
    await fogTools.getByRole('button', { name: 'Done' }).click();

    // Movement ruler (DESIGN.md §6.5): drag to measure; the TV shows the same reading; Escape
    // clears it.
    await console_.getByRole('button', { name: 'Ruler' }).click();
    box = await settledBox(canvas);
    mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await console_.mouse.move(mid.x - 100, mid.y);
    await console_.mouse.down();
    await console_.mouse.move(mid.x + 100, mid.y + 40, { steps: 5 });
    await console_.mouse.up();
    const reading = (await console_.getByTestId('ruler-label').textContent()) ?? '';
    expect(reading).toMatch(/^\d+ squares · \d+ ft$/);
    await expect(player.getByTestId('ruler-label')).toHaveText(reading);
    await console_.keyboard.press('Escape');
    await expect(player.getByTestId('ruler-label')).toHaveCount(0);
    await console_.keyboard.press('Escape');
    await expect(console_.getByRole('button', { name: 'Ruler' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // The player camera (ADR 0097): Fit tokens with its own zoom, then Mirror my view, which
    // has the TV follow the GM's zoom. Each is kept in the scene's file.
    const scenesDir = join(library, 'campaigns', 'smoke-campaign', 'scenes');
    const gridCamera = async () => {
      for (const name of await readdir(scenesDir)) {
        if (!name.endsWith('.json')) continue;
        const scene = JSON.parse(await readFile(join(scenesDir, name), 'utf8'));
        if (scene.title === 'Blank grid') {
          return scene.playerCamera as { mode: string; zoom: number; fitZoom?: number };
        }
      }
      return null;
    };
    await console_.getByRole('button', { name: 'Camera', exact: true }).click();
    const cameraPop = console_.getByRole('dialog', { name: 'Player camera' });
    await cameraPop.getByRole('button', { name: 'Fit tokens' }).click();
    await cameraPop.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(async () => (await gridCamera())?.fitZoom ?? 1).toBeGreaterThan(1);
    expect((await gridCamera())?.mode).toBe('fitTokens');
    await cameraPop.getByRole('button', { name: 'Mirror my view' }).click();
    await expect.poll(async () => (await gridCamera())?.mode).toBe('manual');
    const mirrored = (await gridCamera())!.zoom;
    await console_.keyboard.press('Escape');
    await console_.mouse.move(mid.x, mid.y);
    await console_.mouse.wheel(0, -400);
    await expect.poll(async () => (await gridCamera())?.zoom).not.toBe(mirrored);
    await console_.getByRole('button', { name: 'Camera', exact: true }).click();
    await cameraPop.getByRole('button', { name: 'Fit map' }).click();
    await expect.poll(async () => (await gridCamera())?.mode).toBe('fitMap');
    await console_.keyboard.press('Escape');

    // Session log (ADR 0040): the fight that ended and the scenes sent to the TV filled one
    // session on their own; the recap is the DM's, saved to the session's file.
    await tab('Campaign').click();
    await openCampaignTab(console_, 'Sessions');
    const sessionCard = console_.getByTestId('session-card');
    await expect(sessionCard).toHaveCount(1);
    await expect(sessionCard).toContainText('Session 1');
    await expect(sessionCard).toContainText('XP');
    await expect(sessionCard).toContainText('The Sunken Keep');
    await expect(sessionCard).toContainText('Blank grid');
    await sessionCard.getByRole('textbox', { name: 'Body' }).fill('The party held the bridge.');
    const sessionsDir = join(library, 'campaigns', 'smoke-campaign', 'sessions');
    await expect
      .poll(async () => {
        const [file] = await readdir(sessionsDir);
        return file
          ? (await readFile(join(sessionsDir, file), 'utf8')).includes('held the bridge')
          : false;
      })
      .toBe(true);
    await tab('VTT').click();

    // Music: a folder is scanned in place, the track lists, and Play reaches the tray.
    const songs = await scratchDir('trifold-songs-');
    await writeFile(join(songs, 'Tavern Night.wav'), silentWav(2));
    await console_.evaluate((dir) => window.trifold.music.addFolder(dir), songs);
    await dockTool('Music').click();
    await expect(console_.getByTestId('track-row')).toHaveCount(1);
    await expect(console_.getByTestId('track-row')).toContainText('Tavern Night');
    await console_.getByTestId('track-row').getByRole('button', { name: 'Play now' }).click();
    await expect(console_.getByRole('contentinfo')).toContainText('Tavern Night');
    await expect(
      console_.getByTestId('music-player').getByRole('button', { name: 'Pause', exact: true }),
    ).toBeVisible();

    // Phone audio receiver (ADR 0007): on Windows the helper lists paired phones (none on CI)
    // through the bundled PowerShell script; elsewhere it reports itself unsupported.
    const phoneAudio = await console_.evaluate(() => window.trifold.phoneAudio.status());
    expect(phoneAudio.state).toBe('off');
    expect(phoneAudio.supported).toBe(process.platform === 'win32');
    const phones = await console_.evaluate(() => window.trifold.phoneAudio.listDevices());
    expect(Array.isArray(phones)).toBe(true);

    // Audio source (ADR 0007): choosing Phone pauses Trifold's player, hides it, and swaps the
    // strip's controls for the phone's; choosing This computer brings the player back.
    await console_.getByRole('button', { name: 'Phone', exact: true }).click();
    await expect(console_.getByTestId('music-player')).toHaveCount(0);
    await expect(console_.getByTestId('phone-audio')).toBeVisible();
    await expect(strip.locator('[data-strip="phone"]')).toBeVisible();
    await expect(strip.getByRole('button', { name: /^(Play|Pause) music$/ })).toHaveCount(0);
    await expect(strip.getByRole('button', { name: /Mute all audio/ })).toHaveCount(0);
    await console_.getByRole('button', { name: 'This computer', exact: true }).click();
    await expect(console_.getByTestId('music-player')).toBeVisible();
    await expect(
      console_.getByTestId('music-player').getByRole('button', { name: 'Play', exact: true }),
    ).toBeVisible();

    // Campaign export and import (ADR 0015): a fresh start without the party goes out through
    // the save dialog and comes back in as a copy beside the original.
    const exported = join(away, 'Smoke Campaign.trifold-campaign');
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, exported);
    await console_.getByRole('button', { name: 'Library', exact: true }).click();
    await libNav('Campaigns').click();
    await console_.getByRole('button', { name: 'Export Smoke Campaign…' }).click();
    await console_.getByRole('radio', { name: 'Fresh start' }).click();
    await console_.getByRole('checkbox', { name: /^Party/ }).click();
    await console_.getByRole('button', { name: 'Export…' }).click();
    await expect(console_.getByText(`Exported to ${exported}`)).toBeVisible();
    await pickNext(exported);
    await console_.getByRole('button', { name: 'Create campaign' }).click();
    await console_.getByRole('radio', { name: 'Trifold campaign file' }).check();
    await console_.getByRole('button', { name: 'Choose Trifold file…' }).click();
    await console_.getByRole('button', { name: 'Import as a copy' }).click();
    await expect(console_.getByTestId('campaign-package-result')).toContainText(
      'Imported Smoke Campaign (copy)',
    );
    const copyDir = join(library, 'campaigns', 'smoke-campaign-2');
    expect(JSON.parse(await readFile(join(copyDir, 'campaign.json'), 'utf8')).name).toBe(
      'Smoke Campaign (copy)',
    );
    expect(await readdir(join(copyDir, 'pcs'))).toEqual([]);

    // Archive (DESIGN.md §6.3) takes the copy out of the list until Show archived.
    const copyCard = console_
      .getByTestId('campaign-card')
      .filter({ hasText: 'Smoke Campaign (copy)' });
    const archivedOnDisk = async () =>
      JSON.parse(await readFile(join(copyDir, 'campaign.json'), 'utf8')).archived === true;
    await copyCard.getByRole('button', { name: 'Archive Smoke Campaign (copy)' }).click();
    await expect(copyCard).toHaveCount(0);
    expect(await archivedOnDisk()).toBe(true);
    await console_.getByRole('checkbox', { name: 'Show archived' }).check();
    await copyCard.getByRole('button', { name: 'Unarchive Smoke Campaign (copy)' }).click();
    await expect.poll(archivedOnDisk).toBe(false);

    // Deleting a book (ADR 0065) asks for DELETE, then takes its records out of the file and
    // remembers it, so Re-parse leaves it out. Last, since the steps above use the test file.
    await libNav('Compendium').click();
    await console_.getByRole('button', { name: 'Sources', exact: true }).click();
    await console_.getByRole('tab', { name: 'Books' }).click();
    await bookRows
      .filter({ hasText: 'System Reference Document 5.1' })
      .getByRole('button', { name: 'Delete System Reference Document 5.1' })
      .click();
    const deleteBook = console_.getByTestId('delete-books');
    await expect(deleteBook).toContainText('7 records leave your Library');
    await deleteBook
      .getByRole('textbox', { name: 'Type DELETE to delete System Reference Document 5.1' })
      .fill('DELETE');
    await deleteBook.getByRole('button', { name: 'Delete book' }).click();
    await expect(bookRows).toHaveCount(2);
    const sourceFile = JSON.parse(
      await readFile(join(library, 'sources', report.sourceId, 'source.json'), 'utf8'),
    );
    expect(sourceFile.deletedBooks).toEqual(['system reference document 5 1']);
    // Re-read, as marking a book's rules does: the deleted book stays out.
    await bookRows
      .filter({ hasText: 'System Reference Document 5.2.1' })
      .getByRole('checkbox', { name: 'Select System Reference Document 5.2.1' })
      .click();
    await console_
      .getByRole('combobox', { name: 'Rules for the selected books' })
      .selectOption('2024');
    // Wait for the re-read itself: the file marks 5.2.1 as 2024 rules and still holds its
    // records, and only then is the deleted book's absence worth checking (audit smoke#2).
    const sourceDir = join(library, 'sources', report.sourceId);
    await expect(async () => {
      const marked = JSON.parse(await readFile(join(sourceDir, 'source.json'), 'utf8'));
      expect(marked.edition2024Books).toContain('System Reference Document 5.2.1');
      const lines = await readFile(join(sourceDir, 'records.jsonl'), 'utf8');
      expect(lines).toContain('"sourceBook":"System Reference Document 5.2.1"');
      expect(lines).not.toContain('"sourceBook":"System Reference Document 5.1"');
    }).toPass({ timeout: 15_000 });
    await expect(bookRows).toHaveCount(2);

    // Bundled glyphs are served to the player over the media scheme (only when fetched).
    if (existsSync(join(__dirname, '..', '..', '..', 'resources', 'icons', 'glyphs.json'))) {
      const loads = (url: string) =>
        player.evaluate(
          (src) =>
            new Promise<boolean>((resolve) => {
              // The smoke project has no DOM lib; this runs in the page.
              type Img = {
                onload: (() => void) | null;
                onerror: (() => void) | null;
                src: string;
                naturalWidth: number;
              };
              const doc = (globalThis as unknown as { document: { createElement(t: 'img'): Img } })
                .document;
              const img = doc.createElement('img');
              img.onload = () => resolve(img.naturalWidth > 0);
              img.onerror = () => resolve(false);
              img.src = src;
            }),
          url,
        );
      expect(await loads('trifold-media://icons/position-marker.svg')).toBe(true);
      expect(await loads('trifold-media://icons/no-such-glyph.svg')).toBe(false);
    }

    // A character a newer Trifold saved is left out of the list, said so, and never written
    // over (DATA-FORMATS.md §5).
    newerFile = join(library, 'characters', `01J${'0'.repeat(22)}C.json`);
    const newerText = JSON.stringify({ schemaVersion: 999, id: `01J${'0'.repeat(22)}C` });
    await mkdir(join(library, 'characters'), { recursive: true });
    await writeFile(newerFile, newerText);
    await libNav('Characters').click();
    await expect(
      console_.getByText('1 character was saved by a newer version of Trifold and isn’t shown.', {
        exact: false,
      }),
    ).toBeVisible();
    expect(await readFile(newerFile, 'utf8')).toBe(newerText);

    // Opening a campaign removes the pictures nothing in it names (ADR 0100): only a name
    // Trifold gives, and only a file older than a day. The copy has not been opened yet; last, as
    // switching campaigns ends live.
    const images = join(copyDir, 'images');
    await mkdir(images, { recursive: true });
    const unused = `01J${'0'.repeat(22)}A.png`;
    const recent = `01J${'0'.repeat(22)}B.png`;
    const byHand = 'map.png';
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    for (const name of [unused, recent, byHand]) await writeFile(join(images, name), 'x');
    await utimes(join(images, unused), lastWeek, lastWeek);
    await utimes(join(images, byHand), lastWeek, lastWeek);
    await libNav('Campaigns').click();
    await copyCard.getByRole('button', { name: 'Open', exact: true }).click();
    await console_.getByRole('button', { name: 'End live and close' }).click();
    await expect(console_.getByRole('heading', { name: 'Smoke Campaign (copy)' })).toBeVisible();
    await expect.poll(() => existsSync(join(images, unused))).toBe(false);
    // The copy’s own scene picture, named by its scene, stays too.
    const left = await readdir(images);
    expect(left).toEqual(expect.arrayContaining([recent, byHand]));
    expect(left).not.toContain(unused);
    expect(left.length).toBeGreaterThan(2);

    // The missing glyph asked for on purpose above fails to load in the TV window, as it should.
    expect(rendererErrors.filter((e) => !e.includes('no-such-glyph.svg'))).toEqual([]);
  } catch (err) {
    await keepLogs({ library, userData }, { app });
    throw err;
  } finally {
    await app.close();
    // Closing flushed the last saves and wrote the day's on-close zip (ADR 0015).
    backupsAfterClose = await readdir(join(library, 'backups')).catch(() => []);
    // A newer file is never written, on a later save or at quit either.
    if (newerFile) newerAfterClose = await readFile(newerFile, 'utf8').catch(() => undefined);
    await removeTemp(userData, library, away, ...scratch);
  }
  expect(backupsAfterClose.some((name) => name.endsWith('-quit.zip'))).toBe(true);
  expect(newerAfterClose).toBe(JSON.stringify({ schemaVersion: 999, id: `01J${'0'.repeat(22)}C` }));
});

/** A valid silent 16-bit mono PCM WAV of `seconds` at 8 kHz. */
function silentWav(seconds: number): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(Math.round(seconds * rate) * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A valid solid-colour RGB PNG of `width` × `height`, for the creature art step. */
function solidPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(2, 9); // RGB
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set([170, 60, 40], y * rowBytes + 1 + x * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
