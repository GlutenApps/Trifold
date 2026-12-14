import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CampaignExportOptions } from '@trifold/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupService } from '../backups';
import { LibraryStore } from '../library/LibraryStore';
import { testLogger } from '../test/support';
import { HomebrewRepository } from '../sources/homebrew';
import { CampaignPackager } from './campaignPackage';
import { CampaignRepository } from './repository';
import { SAMPLE_PACKAGE, SampleCampaign, sampleIds } from './sampleCampaign';

const logger = testLogger();

interface Library {
  root: string;
  store: LibraryStore;
  campaigns: CampaignRepository;
  packager: CampaignPackager;
}

/** Every temp folder a test makes, removed after it. */
const temps: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(async () => {
  // Retries: on Windows, OneDrive and virus scanners hold a file for a moment after it is written.
  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

async function library(): Promise<Library> {
  const root = await tempDir('trifold-sample-');
  const store = await LibraryStore.open(root);
  const campaigns = new CampaignRepository(store, logger);
  const packager = new CampaignPackager({
    store,
    campaigns,
    homebrew: new HomebrewRepository(store, logger),
    backups: new BackupService(store, logger),
    logger,
    appVersion: '0.0.0-test',
    hasRecord: () => true,
  });
  return { root, store, campaigns, packager };
}

describe('SampleCampaign', () => {
  let bundled: string;

  /** A stand-in for the bundled file: a small campaign exported from another Library. */
  beforeEach(async () => {
    const maker = await library();
    const bundle = await maker.campaigns.create('Lantern Sample');
    bundled = join(await tempDir('trifold-bundle-'), 'sample.trifold-campaign');
    await maker.packager.exportTo(
      bundle.campaign.id,
      CampaignExportOptions.parse({ state: 'fresh' }),
      bundled,
    );
  });

  it('adds the sample to a Library once, and never again after it is deleted', async () => {
    const lib = await library();
    const sample = new SampleCampaign(bundled, logger);
    expect(lib.store.getSettings().sampleCampaign.added).toBe(false);

    await sample.seedOnce(lib.store, lib.packager);
    const [added] = await lib.campaigns.list();
    expect(added?.name).toBe('Lantern Sample');
    expect(lib.store.getSettings().sampleCampaign.added).toBe(true);
    expect(await sample.status(lib.store, lib.packager)).toEqual({
      available: true,
      present: true,
      name: 'Lantern Sample',
    });

    await lib.campaigns.remove(added!.id);
    await sample.seedOnce(lib.store, lib.packager);
    expect(await lib.campaigns.list()).toEqual([]);
    expect((await sample.status(lib.store, lib.packager)).present).toBe(false);

    // The flag is in library.json, so a reopened Library remembers it too.
    const reopened = await LibraryStore.open(lib.root);
    expect(reopened.getSettings().sampleCampaign.added).toBe(true);
  });

  it('adds it back on request, and resets it with a safety backup when present', async () => {
    const lib = await library();
    const sample = new SampleCampaign(bundled, logger);
    await sample.seedOnce(lib.store, lib.packager);
    const [first] = await lib.campaigns.list();
    await lib.campaigns.remove(first!.id);

    const added = await sample.add(lib.store, lib.packager);
    expect(added.mode).toBe('new');
    expect(await lib.campaigns.list()).toHaveLength(1);

    const reset = await sample.add(lib.store, lib.packager);
    expect(reset.mode).toBe('replace');
    expect(reset.safety).toMatch(/\.zip$/);
    expect(await lib.campaigns.list()).toHaveLength(1);
    expect(await readdir(join(lib.root, 'backups'))).toContain(reset.safety);
  });

  it('gives each Library its own ids, and keeps them when the sample is put back', async () => {
    const shipped = (await (await library()).packager.inspect(bundled)).manifest!.campaign!.id;
    const sample = new SampleCampaign(bundled, logger);
    const one = await library();
    const two = await library();
    await sample.seedOnce(one.store, one.packager);
    await sample.seedOnce(two.store, two.packager);
    const [a] = await one.campaigns.list();
    const [b] = await two.campaigns.list();
    expect(a!.id).not.toBe(shipped);
    expect(b!.id).not.toBe(a!.id);
    // The shipped id's time, so this Library knows its copy.
    expect(a!.id.slice(0, 10)).toBe(shipped.slice(0, 10));
    expect(await sample.status(one.store, one.packager)).toMatchObject({ present: true });

    const before = await one.campaigns.bundleOf(a!.slug);
    // Its conversations stay with it (ADR 0103, ADR 0104).
    const talk = join(one.root, 'campaigns', a!.slug, 'messages', '01JTALK.json');
    await mkdir(dirname(talk), { recursive: true });
    await writeFile(talk, '{"talk":1}');
    const reset = await sample.add(one.store, one.packager);
    expect(await readFile(talk, 'utf8')).toBe('{"talk":1}');
    expect(reset.mode).toBe('replace');
    expect(reset.campaign.id).toBe(a!.id);
    const after = await one.campaigns.bundleOf(a!.slug);
    expect(after.notes.map((n) => n.id).sort()).toEqual(before.notes.map((n) => n.id).sort());
    expect(await one.campaigns.list()).toHaveLength(1);
  });

  it('moves a copy added with the shipped ids to ids of its own when it is put back', async () => {
    const lib = await library();
    const sample = new SampleCampaign(bundled, logger);
    await lib.packager.importFrom(bundled, 'new');
    await sample.seedOnce(lib.store, lib.packager);
    const [old] = await lib.campaigns.list();
    expect(await sample.status(lib.store, lib.packager)).toMatchObject({ present: true });

    const reset = await sample.add(lib.store, lib.packager);
    expect(reset.mode).toBe('replace');
    expect(reset.campaign.id).not.toBe(old!.id);
    expect(reset.campaign.slug).toBe(old!.slug);
    expect(await lib.campaigns.list()).toHaveLength(1);
    // Put back again, it keeps those.
    expect((await sample.add(lib.store, lib.packager)).campaign.id).toBe(reset.campaign.id);
  });

  /** A Library with its own copy and another Library's copy imported beside it. */
  async function withForeignCopy(sample: SampleCampaign) {
    const lib = await library();
    const other = await library();
    await sample.seedOnce(lib.store, lib.packager);
    await sample.seedOnce(other.store, other.packager);
    const [own] = await lib.campaigns.list();
    const [theirs] = await other.campaigns.list();
    const file = join(await tempDir('trifold-foreign-'), 'theirs.trifold-campaign');
    await other.packager.exportTo(
      theirs!.id,
      CampaignExportOptions.parse({ state: 'fresh' }),
      file,
    );
    await lib.packager.importFrom(file, 'new');
    expect((await lib.campaigns.list()).map((c) => c.id).sort()).toEqual(
      [own!.id, theirs!.id].sort(),
    );
    return { lib, own: own!, theirs: theirs! };
  }

  /** Puts a campaign first in the list, as opening it last does. */
  async function openLast(lib: Library, campaignId: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await lib.campaigns.open(campaignId);
    await lib.campaigns.touch();
  }

  it.each(['own', 'theirs'] as const)(
    "puts back this Library's own copy, not another Library's (%s opened last)",
    async (last) => {
      const sample = new SampleCampaign(bundled, logger);
      const { lib, own, theirs } = await withForeignCopy(sample);
      await openLast(lib, last === 'own' ? own.id : theirs.id);
      expect(lib.store.getSettings().sampleCampaign.campaignId).toBe(own.id);

      const reset = await sample.add(lib.store, lib.packager);
      expect(reset.mode).toBe('replace');
      expect(reset.campaign.id).toBe(own.id);
      expect((await lib.campaigns.list()).map((c) => c.id).sort()).toEqual(
        [own.id, theirs.id].sort(),
      );
    },
  );

  it('refuses to guess when several campaigns could be the sample and none is recorded', async () => {
    const sample = new SampleCampaign(bundled, logger);
    const { lib } = await withForeignCopy(sample);
    // As a Library whose copy was added before library.json named it.
    await lib.store.updateSettings({ sampleCampaign: { added: true } });
    expect(await sample.status(lib.store, lib.packager)).toMatchObject({ present: true });
    await expect(sample.add(lib.store, lib.packager)).rejects.toThrow(
      'More than one campaign could be the sample',
    );
    expect(await lib.campaigns.list()).toHaveLength(2);
  });

  it('adds a new copy when the recorded one was deleted, leaving the other alone', async () => {
    const sample = new SampleCampaign(bundled, logger);
    const { lib, own, theirs } = await withForeignCopy(sample);
    await lib.campaigns.remove(own.id);
    expect((await sample.status(lib.store, lib.packager)).present).toBe(false);
    const added = await sample.add(lib.store, lib.packager);
    expect(added.mode).toBe('new');
    expect(added.campaign.id).not.toBe(theirs.id);
    expect(lib.store.getSettings().sampleCampaign.campaignId).toBe(added.campaign.id);
  });

  it('skips a build without the sample and tries again next time', async () => {
    const lib = await library();
    const missing = new SampleCampaign(join(lib.root, 'nowhere.trifold-campaign'), logger);
    await missing.seedOnce(lib.store, lib.packager);
    expect(await lib.campaigns.list()).toEqual([]);
    expect(lib.store.getSettings().sampleCampaign.added).toBe(false);
    expect(await missing.status(lib.store, lib.packager)).toEqual({
      available: false,
      present: false,
      name: null,
    });
    await expect(missing.add(lib.store, lib.packager)).rejects.toThrow('no sample campaign');
  });

  it('does not add a second copy to a Library that imported it by hand', async () => {
    const lib = await library();
    await lib.packager.importFrom(bundled, 'new');
    await new SampleCampaign(bundled, logger).seedOnce(lib.store, lib.packager);
    expect(await lib.campaigns.list()).toHaveLength(1);
    expect(lib.store.getSettings().sampleCampaign.added).toBe(true);
  });

  // The real package, when this checkout has built it (`pnpm build:sample`).
  const real = join(__dirname, '..', '..', '..', '..', '..', 'resources', SAMPLE_PACKAGE);
  it.skipIf(!existsSync(real))('imports the bundled Greyford sample intact', async () => {
    const lib = await library();
    await new SampleCampaign(real, logger).seedOnce(lib.store, lib.packager);
    const [summary] = await lib.campaigns.list();
    expect(summary?.name).toBe('The Lantern at Greyford');
    const bundle = await lib.campaigns.bundleOf(summary!.slug);
    expect(bundle.pcs).toHaveLength(4);
    expect(bundle.encounters).toHaveLength(4);
    const gorge = bundle.scenes.find((s) => s.title === 'Grey Gorge')!;
    expect(gorge.tokens).toHaveLength(19);
    // Both backgrounds landed in the campaign folder.
    for (const background of gorge.backgrounds!) {
      const image = await readFile(
        join(lib.root, 'campaigns', summary!.slug, background.image.path),
      );
      expect(image.length).toBeGreaterThan(100_000);
    }
  });
});

describe('sampleIds', () => {
  const shipped = '01JSHIPPEDCAMPA1GN000000000'.slice(0, 26);
  const note = '01JABCDEFGHJKMNPQRSTVWXYZ0';

  it('maps the campaign to its id and everything else to a ULID of its own', () => {
    const mine = sampleIds('01KMYCAMPAIGN0000000000000', shipped);
    expect(mine(shipped)).toBe('01KMYCAMPAIGN0000000000000');
    const id = mine(note);
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(id.slice(0, 10)).toBe(note.slice(0, 10));
    expect(id).not.toBe(note);
    // The same in every call, and another campaign's are others.
    expect(sampleIds('01KMYCAMPAIGN0000000000000', shipped)(note)).toBe(id);
    expect(sampleIds('01KOTHERCAMPA1GN0000000000'.slice(0, 26), shipped)(note)).not.toBe(id);
    expect(mine('not-a-ulid')).toMatch(/^01K0000000[0-9A-HJKMNP-TV-Z]{16}$/);
  });
});
