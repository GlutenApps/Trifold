import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCompendiumXml } from '@trifold/importers';
import {
  CAMPAIGN_ENTITIES,
  CAMPAIGN_SCHEMA_VERSION,
  CampaignExportOptions,
  defaultLibrarySettings,
  nowIso,
  PC_SCHEMA_VERSION,
  type CompendiumRecord,
  type RecordRef,
} from '@trifold/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackupService } from '../backups';
import { LibraryStore } from '../library/LibraryStore';
import { goblinWarrior, sampleXml, testLogger } from '../test/support';
import { campaignCreatures, HomebrewRepository } from '../sources/homebrew';
import yazl from 'yazl';
import { writeZipTo } from '../zipWrite';
import { CampaignPackager, readAllEntries, readPackage, ZipTooLarge } from './campaignPackage';
import { CampaignRepository } from './repository';

const logger = testLogger();
const fixture = sampleXml();
const { records } = parseCompendiumXml(fixture, { sourceId: 'src', defaultEdition: '2014' });
const goblin = goblinWarrior(records);

interface Library {
  root: string;
  store: LibraryStore;
  campaigns: CampaignRepository;
  homebrew: HomebrewRepository;
  packager: CampaignPackager;
}

async function library(known: (ref: RecordRef) => boolean = () => false): Promise<Library> {
  const root = await mkdtemp(join(tmpdir(), 'trifold-package-'));
  const store = await LibraryStore.open(root);
  const campaigns = new CampaignRepository(store, logger);
  const homebrew = new HomebrewRepository(store, logger);
  const backups = new BackupService(store, logger);
  const packager = new CampaignPackager({
    store,
    campaigns,
    homebrew,
    backups,
    logger,
    appVersion: '0.0.0-test',
    hasRecord: known,
  });
  return { root, store, campaigns, homebrew, packager };
}

const options = (patch: Partial<CampaignExportOptions> = {}) => CampaignExportOptions.parse(patch);

describe('CampaignPackager', () => {
  let a: Library;
  let b: Library;
  let out: string;
  let campaignId: string;
  let wolf: CompendiumRecord;

  /** Sunken Keep in Library A: a hurt PC, a dead NPC with a homebrew stat block, a map. */
  beforeEach(async () => {
    a = await library();
    b = await library((ref) => ref.sourceId === 'src');
    out = await mkdtemp(join(tmpdir(), 'trifold-exports-'));
    wolf = await a.homebrew.save(a.homebrew.copyOf(goblin));
    const bundle = await a.campaigns.create('Sunken Keep');
    campaignId = bundle.campaign.id;
    const slug = bundle.campaign.slug;
    await mkdir(join(a.root, 'campaigns', slug, 'tokens'), { recursive: true });
    await writeFile(join(a.root, 'campaigns', slug, 'tokens', 'thora.png'), 'png-thora');
    await writeFile(join(a.root, 'campaigns', slug, 'images', 'bridge.png'), 'png-bridge');
    await a.campaigns.savePc({
      schemaVersion: PC_SCHEMA_VERSION,
      id: 'PC1',
      name: 'Thora',
      playerName: '',
      classText: '',
      level: 3,
      maxHp: 30,
      currentHp: 9,
      ac: 15,
      initiativeBonus: 2,
      speed: 30,
      passives: { perception: 12, insight: 10, investigation: 10 },
      saves: {},
      notes: '',
      portrait: 'tokens/thora.png',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    const ref = (r: CompendiumRecord): RecordRef => ({
      recordId: r.id,
      sourceId: r.sourceId,
      key: r.key,
      edition: r.edition,
    });
    await a.campaigns.writeEntity('npcs', 'NPC1', {
      schemaVersion: 1,
      id: 'NPC1',
      name: 'Varis',
      recordRef: ref(wolf),
      role: '',
      location: '',
      notes: '',
      isAlive: false,
      hp: { current: 0, max: 7, temp: 0 },
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.campaigns.saveEncounter({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: 'ENC1',
      name: 'Bridge ambush',
      combatants: [
        { id: 't1', ref: { kind: 'record', ref: ref(goblin), name: 'Goblin' }, quantity: 2 },
      ] as never,
      notes: '',
      state: null,
      results: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.campaigns.writeEntity('scenes', 'SCN1', {
      schemaVersion: 1,
      id: 'SCN1',
      kind: 'map',
      title: 'Bridge',
      image: { path: 'images/bridge.png', displayPath: 'images/bridge.png', width: 10, height: 10 },
      audio: { playlistId: 'PL1', ambienceIds: [] },
      tokens: [
        {
          id: 'tok',
          kind: 'creature',
          ref: { kind: 'npc', npcId: 'NPC1', name: 'Varis' },
          label: 'Varis',
          x: 3,
          y: 4,
          dead: true,
        },
      ],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.campaigns.writeEntity('timers', 'TMR1', {
      schemaVersion: 1,
      id: 'TMR1',
      name: 'Decide',
      durationSec: 60,
      chime: false,
      showOnTv: true,
      order: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.campaigns.writeEntity('pinnedRolls', 'PIN1', {
      schemaVersion: 1,
      id: 'PIN1',
      name: "Thora's stats",
      label: '4d6kh3',
      expression: '4d6kh3',
      total: 15,
      faces: '4d6: 6, 5, 4, 1 → 6, 5, 4',
      kind: 'dice',
      source: 'pool',
      rolledAt: nowIso(),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.campaigns.writeEntity('counters', 'CTR1', {
      schemaVersion: 1,
      id: 'CTR1',
      name: 'Ritual rounds',
      initial: 5,
      value: 2,
      min: 0,
      step: 5,
      order: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await a.store.updateSettings({
      workspace: {
        ...defaultLibrarySettings().workspace,
        consoles: {
          [slug]: {
            stage: { groups: [{ tabs: ['encounters'], active: 'encounters' }] },
            dock: { state: 'narrow' },
          },
        } as never,
      },
    });
  });

  afterEach(async () => {
    for (const dir of [a.root, b.root, out]) await rm(dir, { recursive: true, force: true });
  });

  it('previews what an export carries and leaves out', async () => {
    expect(await a.packager.preview(campaignId, options())).toEqual({
      pcs: 1,
      homebrew: 1,
      importedRecords: 1,
      art: 0,
    });
    expect((await a.packager.preview(campaignId, options({ party: false }))).pcs).toBe(0);
  });

  it('carries Player Character Content and the shared books’ names in the manifest (ADR 0086)', async () => {
    const characterContent = {
      mode: 'onlyBooks' as const,
      books: [{ kind: 'srd' as const, key: 'srd-2024', name: 'SRD 5.2.1' }],
      letPlayersAsk: true,
    };
    await a.campaigns.updateCampaignOf(await a.campaigns.slugFor(campaignId), (c) => ({
      settings: {
        ...c.settings,
        characterContent,
        shared: { ...c.settings.shared, bookKeys: ['book-gone'] },
      },
    }));
    const file = join(out, 'content.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    const info = await b.packager.inspect(file);
    // A book this Library cannot name keeps its key as its name.
    expect(info.manifest?.campaign).toMatchObject({
      characterContent,
      sharedBooks: [{ key: 'book-gone', name: 'book-gone' }],
    });
  });

  it('leaves no campaign behind when an import is cut short', async () => {
    const file = join(out, 'cut.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    // The import stops at the first picture, as when Trifold is closed part-way.
    const resolve = b.store.resolvePath.bind(b.store);
    const cut = vi.spyOn(b.store, 'resolvePath').mockImplementation((path: string) => {
      if (/images\/.+/.test(path)) throw new Error('stopped');
      return resolve(path);
    });
    await expect(b.packager.importFrom(file, 'new')).rejects.toThrow('stopped');
    cut.mockRestore();
    // Its records are on disk, but with no campaign.json the folder is not a campaign.
    expect((await b.packager.inspect(file)).existing).toBeNull();
    // Importing again gives the whole campaign, pictures and all.
    const result = await b.packager.importFrom(file, 'new');
    const dir = join(b.root, 'campaigns', result.campaign.slug);
    expect(await readFile(join(dir, 'images', 'bridge.png'), 'utf8')).toBe('png-bridge');
    expect((await b.campaigns.bundleOf(result.campaign.slug)).pcs).toHaveLength(1);
  });

  it('moves a campaign in progress to another Library as it is', async () => {
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    const info = await b.packager.inspect(file);
    expect(info.problem).toBeNull();
    expect(info.existing).toBeNull();
    expect(info.manifest?.campaign).toMatchObject({ name: 'Sunken Keep', pcs: 1 });

    const result = await b.packager.importFrom(file, 'new');
    expect(result).toMatchObject({ mode: 'new', homebrewAdded: 1, homebrewKept: 0, unresolved: 0 });
    const imported = await b.campaigns.bundleOf(result.campaign.slug);
    expect(imported.campaign.id).toBe(campaignId);
    expect(imported.pcs[0]).toMatchObject({ name: 'Thora', currentHp: 9 });
    expect(imported.npcs[0]).toMatchObject({ isAlive: false, hp: { current: 0 } });
    expect(imported.scenes[0]!.tokens[0]).toMatchObject({ x: 3, y: 4, dead: true });
    expect(imported.counters).toMatchObject([{ id: 'CTR1', value: 2, min: 0 }]);
    expect(imported.timers).toMatchObject([
      { id: 'TMR1', durationSec: 60, chime: false, showOnTv: true },
    ]);
    expect(imported.pinnedRolls).toMatchObject([{ id: 'PIN1', name: "Thora's stats", total: 15 }]);
    // Music belongs to the other Library.
    expect(imported.scenes[0]).not.toHaveProperty('audio');
    const dir = join(b.root, 'campaigns', result.campaign.slug);
    expect(await readFile(join(dir, 'images', 'bridge.png'), 'utf8')).toBe('png-bridge');
    expect(await readFile(join(dir, 'tokens', 'thora.png'), 'utf8')).toBe('png-thora');
    expect(await b.homebrew.get(wolf.id)).toMatchObject({ displayName: wolf.displayName });
    // The layout stays behind unless asked for.
    expect(b.store.getSettings().workspace.consoles[result.campaign.slug]).toBeUndefined();
  });

  it('makes a fresh start for a new group, without the party or its pictures', async () => {
    const file = join(out, 'fresh.trifold-campaign');
    await a.packager.exportTo(
      campaignId,
      options({ state: 'fresh', party: false, layout: true }),
      file,
    );
    const result = await b.packager.importFrom(file, 'new');
    const imported = await b.campaigns.bundleOf(result.campaign.slug);
    expect(imported.pcs).toEqual([]);
    expect(imported.npcs[0]!.isAlive).toBe(true);
    expect(imported.npcs[0]).not.toHaveProperty('hp');
    expect(imported.scenes[0]!.tokens[0]).toMatchObject({ x: 3, y: 4, dead: false });
    expect(imported.counters).toMatchObject([{ name: 'Ritual rounds', value: 5, min: 0 }]);
    const dir = join(b.root, 'campaigns', result.campaign.slug);
    expect(await readdir(join(dir, 'tokens'))).toEqual([]);
    expect(b.store.getSettings().workspace.consoles[result.campaign.slug]).toBeDefined();
  });

  it('never bundles imported sources and counts what the other Library lacks', async () => {
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options({ homebrew: false }), file);
    const names = await import('../backups').then((m) => m.readZipSummary(file));
    expect(names.names.some((n) => n.startsWith('sources/'))).toBe(false);
    expect(names.names.some((n) => n.startsWith('homebrew/'))).toBe(false);
    // Library A does not know the imported goblin's source, nor (homebrew off) the wolf here.
    const c = await library();
    try {
      const result = await c.packager.importFrom(file, 'new');
      expect(result.unresolved).toBe(2);
    } finally {
      await rm(c.root, { recursive: true, force: true });
    }
  });

  it('brings an archived campaign in unarchived, as an import or a duplicate', async () => {
    const slug = await a.campaigns.slugFor(campaignId);
    await a.campaigns.updateCampaignOf(slug, () => ({ archived: true }));
    const file = join(out, 'archived.trifold-campaign');
    await a.packager.exportTo(campaignId, options({ state: 'fresh' }), file);
    const imported = await b.packager.importFrom(file, 'new');
    const copied = await a.packager.importFrom(file, 'copy');
    const duplicated = await a.packager.duplicate(campaignId);
    for (const result of [imported, copied, duplicated]) {
      expect(result.campaign.archived).toBeFalsy();
    }
    // The original stays archived.
    expect((await a.campaigns.list()).find((c) => c.id === campaignId)?.archived).toBe(true);
  });

  it('asks before touching a campaign the Library already has: replace or copy', async () => {
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options({ state: 'fresh' }), file);
    const info = await a.packager.inspect(file);
    expect(info.existing).toMatchObject({ id: campaignId, name: 'Sunken Keep' });
    await expect(a.packager.importFrom(file, 'new')).rejects.toThrow(/replace it or import a copy/);

    const copy = await a.packager.importFrom(file, 'copy');
    expect(copy.campaign.id).not.toBe(campaignId);
    expect(copy.campaign.name).toBe('Sunken Keep (copy)');
    // Slugs drop bracketed text, as every normalizeKey does: the copy gets the next free one.
    expect(copy.campaign.slug).toBe('sunken-keep-2');
    const copied = await a.campaigns.bundleOf(copy.campaign.slug);
    expect(copied.pcs[0]!.id).not.toBe('PC1');
    expect(copied.scenes[0]!.tokens[0]!.ref).toMatchObject({ npcId: copied.npcs[0]!.id });

    // Replace: the same campaign, now in its fresh state, after a safety backup. The table's
    // devices, claims and settings stay; a claim on a character the file lacks goes.
    const playersFile = join(a.root, 'campaigns', 'sunken-keep', 'players.json');
    const claim = { deviceId: 'D1', claimedAt: nowIso() };
    await writeFile(
      playersFile,
      JSON.stringify({
        schemaVersion: 1,
        devices: [],
        claims: [
          { creatureKind: 'pc', creatureId: 'PC1', ...claim },
          { creatureKind: 'pc', creatureId: 'GONE', ...claim },
        ],
        reclaimMode: 'pin',
      }),
    );
    // Conversations and their pictures (ADR 0103) and sheet notices (ADR 0093) are the table's
    // own too, and no export carries them.
    const keep = join(a.root, 'campaigns', 'sunken-keep');
    await mkdir(join(keep, 'messages', 'pictures'), { recursive: true });
    await writeFile(join(keep, 'messages', '01JTALK.json'), '{"talk":1}');
    await writeFile(join(keep, 'messages', 'pictures', '01JPIC.png'), 'png');
    await writeFile(join(keep, 'sheet-notices.json'), '{"notices":[]}');
    const replaced = await a.packager.importFrom(file, 'replace');
    expect(await readFile(join(keep, 'messages', '01JTALK.json'), 'utf8')).toBe('{"talk":1}');
    expect(await readFile(join(keep, 'messages', 'pictures', '01JPIC.png'), 'utf8')).toBe('png');
    expect(await readFile(join(keep, 'sheet-notices.json'), 'utf8')).toBe('{"notices":[]}');
    const kept = JSON.parse(await readFile(playersFile, 'utf8')) as {
      claims: { creatureId: string }[];
      reclaimMode: string;
    };
    expect(kept.claims.map((c) => c.creatureId)).toEqual(['PC1']);
    expect(kept.reclaimMode).toBe('pin');
    expect(replaced.safety).toMatch(/-pre-restore\.zip$/);
    expect(replaced.campaign.id).toBe(campaignId);
    const after = await a.campaigns.bundleOf(replaced.campaign.slug);
    expect(after.pcs[0]).not.toHaveProperty('currentHp');
    expect((await a.campaigns.list()).map((c) => c.name).sort()).toEqual([
      'Sunken Keep',
      'Sunken Keep (copy)',
    ]);
  });

  it('carries the campaign’s own creatures, renewing their ids and source for a copy (ADR 0035)', async () => {
    const slug = (await a.campaigns.list()).find((c) => c.id === campaignId)!.slug;
    const creatures = new HomebrewRepository(
      a.store,
      logger,
      campaignCreatures(slug, 'Sunken Keep'),
    );
    const grik = await creatures.save({ ...creatures.copyOf(goblin), displayName: 'Grik' });
    expect(grik.sourceId).toBe(`campaign:${slug}`);
    await a.campaigns.open(campaignId);
    await a.campaigns.saveEncounter({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: '',
      name: 'Lookouts',
      combatants: [
        {
          id: 'row',
          ref: {
            kind: 'record',
            ref: {
              recordId: grik.id,
              sourceId: grik.sourceId,
              key: grik.key,
              edition: grik.edition,
            },
            name: 'Grik',
          },
          quantity: 1,
          role: 'enemy',
          hidden: false,
        },
      ],
      notes: '',
      state: null,
      results: [],
      createdAt: '',
      updatedAt: '',
    });
    const file = join(out, 'creatures.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);

    // Into another Library under the same name: the same creature, nothing to report missing.
    const moved = await b.packager.importFrom(file, 'new');
    const there = new HomebrewRepository(
      b.store,
      logger,
      campaignCreatures(moved.campaign.slug, 'Sunken Keep'),
    );
    expect((await there.list()).map((r) => [r.id, r.displayName])).toEqual([[grik.id, 'Grik']]);

    // As a copy beside the original: new ids and the copy's own source, wherever they are named.
    const copy = await a.packager.importFrom(file, 'copy');
    const copied = new HomebrewRepository(
      a.store,
      logger,
      campaignCreatures(copy.campaign.slug, 'Sunken Keep (copy)'),
    );
    const [renewed] = await copied.list();
    expect(renewed!.id).not.toBe(grik.id);
    expect(renewed!.id).toMatch(/^creature:monster:/);
    expect(renewed!.sourceId).toBe(`campaign:${copy.campaign.slug}`);
    const row = (await a.campaigns.bundleOf(copy.campaign.slug)).encounters[0]!.combatants[0]!;
    expect(row.ref.kind === 'record' && row.ref.ref).toMatchObject({
      recordId: renewed!.id,
      sourceId: `campaign:${copy.campaign.slug}`,
    });
    expect((await creatures.list()).map((r) => r.id)).toEqual([grik.id]);
  });

  it('duplicates a campaign in its Library, without what ties it to players', async () => {
    const slug = await a.campaigns.slugFor(campaignId);
    const [pc] = (await a.campaigns.bundleOf(slug)).pcs;
    await a.campaigns.savePc({
      ...pc!,
      approvals: [{ id: 'hp.40.30', answer: 'approved', at: nowIso() }],
    });
    await writeFile(join(a.root, 'campaigns', slug, 'players.json'), '{"devices":[]}');

    const result = await a.packager.duplicate(campaignId);
    expect(result.mode).toBe('copy');
    expect(result.campaign).toMatchObject({ name: 'Sunken Keep (copy)' });
    expect(result.campaign.id).not.toBe(campaignId);
    expect(result.campaign.slug).not.toBe(slug);
    const copy = await a.campaigns.bundleOf(result.campaign.slug);
    expect(copy.pcs[0]).toMatchObject({ name: 'Thora', currentHp: 9 });
    expect(copy.pcs[0]!.id).not.toBe('PC1');
    expect(copy.pcs[0]).not.toHaveProperty('approvals');
    expect(copy.encounters[0]).toMatchObject({ name: 'Bridge ambush' });
    const dir = join(a.root, 'campaigns', result.campaign.slug);
    expect(await readFile(join(dir, 'images', 'bridge.png'), 'utf8')).toBe('png-bridge');
    expect(await readFile(join(dir, 'tokens', 'thora.png'), 'utf8')).toBe('png-thora');
    await expect(readFile(join(dir, 'players.json'), 'utf8')).rejects.toThrow();
    // The original is as it was.
    const original = await a.campaigns.bundleOf(slug);
    expect(original.campaign.name).toBe('Sunken Keep');
    expect(original.pcs[0]).toMatchObject({ id: 'PC1', approvals: [{ id: 'hp.40.30' }] });
    expect((await a.campaigns.list()).map((c) => c.name).sort()).toEqual([
      'Sunken Keep',
      'Sunken Keep (copy)',
    ]);
  });

  it('carries the creature art of the creatures the campaign uses, and keeps a Library’s own (ADR 0033)', async () => {
    await a.store.writeBytes(`art/monster/${goblin.key}.png`, Buffer.from('png-goblin'));
    await a.store.writeBytes('art/monster/owlbear.png', Buffer.from('png-owlbear'));
    expect((await a.packager.preview(campaignId, options())).art).toBe(1);
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    const { names } = await import('../backups').then((m) => m.readZipSummary(file));
    // The goblin is in an encounter; nothing names the owlbear.
    expect(names.filter((n) => n.startsWith('art/'))).toEqual([`art/monster/${goblin.key}.png`]);

    const result = await b.packager.importFrom(file, 'new');
    expect(result.artAdded).toBe(1);
    expect(await readFile(join(b.root, 'art', 'monster', `${goblin.key}.png`), 'utf8')).toBe(
      'png-goblin',
    );

    // A Library with its own art for the creature keeps it.
    const c = await library();
    try {
      await c.store.writeBytes(`art/monster/${goblin.key}.png`, Buffer.from('png-ours'));
      const again = await c.packager.importFrom(file, 'new');
      expect(again.artAdded).toBe(0);
      expect(await readFile(join(c.root, 'art', 'monster', `${goblin.key}.png`), 'utf8')).toBe(
        'png-ours',
      );
    } finally {
      await rm(c.root, { recursive: true, force: true });
    }
  });

  it('keeps the Library’s own homebrew when an import carries a different version', async () => {
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    const theirs = { ...wolf, displayName: 'Our own wolf' };
    await b.store.writeJson(`homebrew/${wolf.id.replace(/:/g, '_')}.json`, theirs);
    const result = await b.packager.importFrom(file, 'new');
    expect(result).toMatchObject({ homebrewAdded: 0, homebrewKept: 1 });
    expect((await b.homebrew.get(wolf.id))?.displayName).toBe('Our own wolf');
  });

  it('keeps a homebrew file this Library cannot read, newer or damaged, rather than write over it (main-data#10)', async () => {
    const file = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), file);
    const path = join(b.root, 'homebrew', `${wolf.id.replace(/:/g, '_')}.json`);
    await mkdir(join(b.root, 'homebrew'), { recursive: true });
    const newer = JSON.stringify({ ...wolf, schemaVersion: 99, displayName: 'From a newer build' });
    await writeFile(path, newer);
    const result = await b.packager.importFrom(file, 'new');
    expect(result).toMatchObject({ homebrewAdded: 0, homebrewKept: 1 });
    expect(await readFile(path, 'utf8')).toBe(newer);
  });

  it('skips an entity whose id is not a plain id, so a file cannot name a path', async () => {
    const good = join(out, 'keep.trifold-campaign');
    await a.packager.exportTo(campaignId, options(), good);
    // The same export with one more encounter, whose id climbs out of its folder.
    const entries = await readAllEntries(good);
    const [name, bytes] = [...entries].find(([n]) => n.startsWith('campaign/encounters/'))!;
    const escaped = { ...JSON.parse(bytes.toString('utf8')), id: '../../../library' };
    const zip = new yazl.ZipFile();
    for (const [n, data] of entries) zip.addBuffer(data, n);
    zip.addBuffer(Buffer.from(JSON.stringify(escaped)), name.replace(/[^/]+$/, 'extra.json'));
    zip.end();
    const crafted = join(out, 'crafted.trifold-campaign');
    await writeZipTo(zip, crafted);

    const settings = await readFile(join(b.root, 'library.json'), 'utf8');
    const result = await b.packager.importFrom(crafted, 'new');
    expect(await readFile(join(b.root, 'library.json'), 'utf8')).toBe(settings);
    const bundle = await b.campaigns.bundleOf(result.campaign.slug);
    expect(bundle.encounters.map((e) => e.name)).toEqual(['Bridge ambush']);
    // What was left out is counted in the result, which the import's message shows.
    expect(result.skipped).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'campaign import: campaign/encounters/extra.json skipped: its id is not a plain id',
    );
  });

  it('stops reading a zip once it passes a limit, when it is given one', async () => {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.alloc(4000, 1), 'a.bin');
    zip.addBuffer(Buffer.alloc(4000, 2), 'b.bin');
    zip.end();
    const file = join(out, 'big.zip');
    await writeZipTo(zip, file);
    await expect(readAllEntries(file, 5000)).rejects.toBeInstanceOf(ZipTooLarge);
    expect([...(await readAllEntries(file, 8000)).keys()]).toEqual(['a.bin', 'b.bin']);
    expect((await readAllEntries(file)).size).toBe(2);
  });

  it('refuses a Library backup or a foreign file before writing anything', async () => {
    const backups = new BackupService(a.store, logger);
    const zip = await backups.create('manual');
    const info = await b.packager.inspect(join(a.root, 'backups', zip!.name));
    expect(info.problem).toMatch(/Library backup/);
    await expect(b.packager.importFrom(join(a.root, 'backups', zip!.name), 'new')).rejects.toThrow(
      /Library backup/,
    );
    expect(await b.campaigns.list()).toEqual([]);
  });
});

describe('readPackage', () => {
  const now = '2026-12-01T00:00:00.000Z';
  const json = (value: unknown) => Buffer.from(JSON.stringify(value));
  const campaign = {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    id: 'C1',
    name: 'Greyford',
    slug: 'greyford',
    createdAt: now,
    updatedAt: now,
  };

  it('reads every entity group, empty for a folder an older export lacks', () => {
    const warn = vi.fn();
    const { parts, creatures } = readPackage(
      new Map([['campaign/campaign.json', json(campaign)]]),
      warn,
    );
    expect(parts.campaign.id).toBe('C1');
    for (const { folder } of CAMPAIGN_ENTITIES) expect(parts[folder]).toEqual([]);
    expect(creatures).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('skips an entry that does not read, or whose id is not a plain id, with a warning', () => {
    const warn = vi.fn();
    const counter = (id: string) => ({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id,
      name: 'Torches',
      initial: 3,
      value: 3,
      createdAt: now,
      updatedAt: now,
    });
    const { parts, skipped } = readPackage(
      new Map([
        ['campaign/campaign.json', json(campaign)],
        ['campaign/counters/a.json', json(counter('K1'))],
        ['campaign/counters/b.json', json(counter('../K2'))],
        ['campaign/counters/c.json', Buffer.from('{"torn')],
      ]),
      warn,
    );
    expect(parts.counters.map((c) => c.id)).toEqual(['K1']);
    expect(skipped).toBe(2);
    expect(warn.mock.calls.map(([m]) => m)).toEqual([
      'campaign import: campaign/counters/b.json skipped: its id is not a plain id',
      expect.stringMatching(/^campaign import: campaign\/counters\/c\.json skipped: /),
    ]);
  });

  it('throws when the campaign file does not read', () => {
    expect(() =>
      readPackage(new Map([['campaign/campaign.json', Buffer.from('nope')]]), vi.fn()),
    ).toThrow('The campaign file in this export could not be read');
  });
});
