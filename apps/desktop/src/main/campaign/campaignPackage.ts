import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, posix } from 'node:path';
import { ulid } from 'ulid';
import yauzl from 'yauzl';
import yazl from 'yazl';
import type { ZodType } from 'zod';
import { addFileLazily, writeZipTo } from '../zipWrite';
import type {
  BackupManifest,
  CampaignExportPreview,
  CampaignPackageInfo,
  CampaignPackageMode,
  CampaignPackageResult,
} from '@trifold/api';
import {
  filesOnlyLeftOutPcsUse,
  homebrewIdsIn,
  importedSourceRefs,
  prepareExport,
  recordRefsIn,
  withNewIds,
  type CampaignParts,
} from '@trifold/importers';
import {
  campaignSourceId,
  HOMEBREW_SOURCE_ID,
  isBundledSource,
  isCampaignSource,
  RECORD_ID,
} from '@trifold/rules';
import {
  Adventure,
  CAMPAIGN_SCHEMA_VERSION,
  Campaign,
  CampaignCounter,
  CampaignExportOptions,
  CampaignTimer,
  PinnedRoll,
  Session,
  CompendiumRecord,
  Encounter,
  LIBRARY_SCHEMA_VERSION,
  migrate,
  Note,
  NPC,
  PCCard,
  PlayersFile,
  RecordKind,
  Scene,
  ShellLayout,
  type FileKind,
  type RecordRef,
} from '@trifold/schema';
import { parseManifest, readZipSummary, type BackupService } from '../backups';
import { ART_KEY, creatureArtPath } from '../artPaths';
import { writeFileAtomic } from '../library/atomicWrite';
import type { LibraryStore } from '../library/LibraryStore';
import { errorMessage, type Logger } from '../log';
import { fileName as homebrewFile, type HomebrewRepository } from '../sources/homebrew';
import { CAMPAIGN_LAYOUT, entityFile, type CampaignRepository } from './repository';

/**
 * Campaign export and import as `.trifold-campaign` zips (ADR 0015). Export is selection
 * (`prepareExport` in `@trifold/importers`) plus zipping; import validates and migrates every
 * file and writes it through `LibraryStore`, adding homebrew the Library lacks without
 * overwriting the DM's own copies. `CampaignPackager` below.
 */
const MANIFEST = 'manifest.json';
const LAYOUT = 'layout.json';
/** Inside the zip: the campaign folder, then homebrew records beside it. */
const ROOT = 'campaign';
/** Campaign sub-folders that hold media, copied byte for byte. */
const MEDIA = ['images', 'tokens'] as const;
/** The table server's file in a campaign's folder (ADR 0043). */
const PLAYERS_FILE = 'players.json';
/** The campaign's own creatures (ADR 0035): exported as files, imported with their ids fixed up. */
const CREATURES = 'creatures';
/**
 * An entity's id as a file may give it: Trifold writes ULIDs, and the sample campaign and older
 * imports use short plain names. An id is the entity's file name on import, so one that is
 * anything else (a path, most of all) is skipped like any other entry that does not read.
 */
const ENTITY_ID = /^[0-9A-Za-z_-]{1,128}$/;

type EntityFolder =
  | 'pcs'
  | 'encounters'
  | 'adventures'
  | 'notes'
  | 'npcs'
  | 'scenes'
  | 'counters'
  | 'timers'
  | 'pinnedRolls'
  | 'sessions';
const ENTITIES: readonly { folder: EntityFolder; kind: FileKind; schema: ZodType<unknown> }[] = [
  { folder: 'pcs', kind: 'pc', schema: PCCard },
  { folder: 'encounters', kind: 'encounter', schema: Encounter },
  { folder: 'adventures', kind: 'adventure', schema: Adventure },
  { folder: 'notes', kind: 'note', schema: Note },
  { folder: 'npcs', kind: 'npc', schema: NPC },
  { folder: 'scenes', kind: 'scene', schema: Scene },
  { folder: 'counters', kind: 'counter', schema: CampaignCounter },
  { folder: 'timers', kind: 'timer', schema: CampaignTimer },
  { folder: 'pinnedRolls', kind: 'pinnedRoll', schema: PinnedRoll },
  { folder: 'sessions', kind: 'session', schema: Session },
];

/** A zip holds more than the reader was told to take. */
export class ZipTooLarge extends Error {
  constructor() {
    super('The file holds more than can be read');
    this.name = 'ZipTooLarge';
  }
}

/**
 * Every file in a zip, by entry name, read into memory (campaigns are small; maps are a few MB).
 * With `maxBytes`, reading stops with `ZipTooLarge` as soon as the entries' sizes pass it: first
 * by the sizes the zip declares, before an entry is inflated, then by the bytes that come out.
 */
export function readAllEntries(zipPath: string, maxBytes?: number): Promise<Map<string, Buffer>> {
  return new Promise((done, fail) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return fail(err ?? new Error('could not open the file'));
      const out = new Map<string, Buffer>();
      let declared = 0;
      let read = 0;
      const tooLarge = (): void => {
        zipfile.close();
        fail(new ZipTooLarge());
      };
      zipfile.on('error', fail);
      zipfile.on('end', () => done(out));
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zipfile.readEntry();
        declared += entry.uncompressedSize;
        if (maxBytes !== undefined && declared > maxBytes) return tooLarge();
        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) return fail(streamErr ?? new Error('bad entry'));
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => {
            read += c.length;
            if (maxBytes !== undefined && read > maxBytes) {
              stream.destroy();
              return tooLarge();
            }
            chunks.push(c);
          });
          stream.on('error', fail);
          stream.on('end', () => {
            out.set(posix.normalize(entry.fileName), Buffer.concat(chunks));
            zipfile.readEntry();
          });
        });
      });
      zipfile.readEntry();
    });
  });
}

export interface CampaignPackagerDeps {
  store: LibraryStore;
  campaigns: CampaignRepository;
  homebrew: HomebrewRepository;
  backups: BackupService | null;
  logger: Logger;
  appVersion: string;
  /** True when this Library's index holds the record (any enabled or disabled source). */
  hasRecord(ref: RecordRef): boolean;
  /** Books by key, with their names, for the manifest (ADR 0086); absent in tests. */
  bookNames?(keys: readonly string[]): Array<{ key: string; name: string }>;
}

/**
 * `.trifold-campaign` files (ADR 0015): one campaign, its media, the homebrew it uses and,
 * optionally, its console layout, in a zip with a `kind: "campaign"` manifest. Imported sources
 * are never included; the campaign keeps its references by key.
 */
export class CampaignPackager {
  constructor(private readonly deps: CampaignPackagerDeps) {}

  private async read(campaignId: string): Promise<{ slug: string; parts: CampaignParts }> {
    const slug = await this.deps.campaigns.slugFor(campaignId);
    return { slug, parts: await this.deps.campaigns.bundleOf(slug) };
  }

  async preview(campaignId: string, input: CampaignExportOptions): Promise<CampaignExportPreview> {
    const prepared = prepareExport(
      (await this.read(campaignId)).parts,
      CampaignExportOptions.parse(input),
    );
    return {
      pcs: prepared.pcs.length,
      homebrew: homebrewIdsIn(prepared).length,
      importedRecords: importedSourceRefs(prepared).length,
      art: (await this.artOf(prepared)).length,
    };
  }

  /**
   * Creature art (ADR 0033) the campaign uses: the Library-wide picture of every creature it
   * names, by key, whatever its source. Paths in the Library, which are also their paths in the
   * export.
   */
  private async artOf(prepared: CampaignParts): Promise<string[]> {
    const keys = new Set(recordRefsIn(prepared).map((r) => r.key));
    const out: string[] = [];
    for (const key of keys) {
      if (!ART_KEY.test(key)) continue;
      for (const kind of RecordKind.options) {
        const path = creatureArtPath(kind, key);
        if (await isFile(this.deps.store.resolvePath(path))) out.push(path);
      }
    }
    return out;
  }

  /** The books a campaign shares, named as this Library names them (else by key). */
  private sharedBooks(keys: readonly string[]): Array<{ key: string; name: string }> {
    const named = new Map((this.deps.bookNames?.(keys) ?? []).map((b) => [b.key, b.name]));
    return keys.map((key) => ({ key, name: named.get(key) ?? key }));
  }

  /** Writes the export to `target` (atomically: a `.partial` renamed when complete). */
  async exportTo(campaignId: string, input: CampaignExportOptions, target: string): Promise<void> {
    const options = CampaignExportOptions.parse(input);
    const { slug, parts } = await this.read(campaignId);
    const prepared = prepareExport(parts, options);
    const zip = new yazl.ZipFile();
    const json = (path: string, value: unknown) =>
      zip.addBuffer(Buffer.from(JSON.stringify(value, null, 2)), path);

    json(`${ROOT}/campaign.json`, prepared.campaign);
    for (const { folder } of ENTITIES) {
      for (const item of prepared[folder]) json(`${ROOT}/${folder}/${item.id}.json`, item);
    }

    const skip = new Set(filesOnlyLeftOutPcsUse(parts, prepared));
    for (const media of [...MEDIA, CREATURES]) {
      for (const rel of await this.walk(`campaigns/${slug}/${media}`)) {
        const inCampaign = `${media}/${rel}`;
        if (skip.has(inCampaign)) continue;
        addFileLazily(
          zip,
          this.deps.store.resolvePath(`campaigns/${slug}/${inCampaign}`),
          `${ROOT}/${inCampaign}`,
        );
      }
    }

    let homebrew = 0;
    if (options.homebrew) {
      for (const id of homebrewIdsIn(prepared)) {
        const record = await this.deps.homebrew.get(id);
        if (!record) continue;
        json(`homebrew/${homebrewFile(id)}`, record);
        homebrew += 1;
      }
    }

    // Creature art goes with the campaign, so its tokens look the same in the other Library.
    for (const path of await this.artOf(prepared)) {
      addFileLazily(zip, this.deps.store.resolvePath(path), path);
    }

    const layout = options.layout ? this.deps.store.getSettings().workspace.consoles[slug] : null;
    if (layout) json(LAYOUT, layout);

    const manifest: BackupManifest = {
      kind: 'campaign',
      appVersion: this.deps.appVersion,
      librarySchemaVersion: LIBRARY_SCHEMA_VERSION,
      campaignSchemaVersion: CAMPAIGN_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      counts: { campaigns: 1, homebrew, sources: 0 },
      campaign: {
        id: prepared.campaign.id,
        name: prepared.campaign.name,
        pcs: prepared.pcs.length,
        options,
        // What the import shows the GM to keep or change (ADR 0086).
        ...(prepared.campaign.settings.characterContent
          ? { characterContent: prepared.campaign.settings.characterContent }
          : {}),
        sharedBooks: this.sharedBooks(prepared.campaign.settings.shared.bookKeys),
      },
    };
    json(MANIFEST, manifest);
    zip.end();

    const partial = `${target}.partial`;
    await writeZipTo(zip, partial);
    await rename(partial, target);
    this.deps.logger.info(
      `campaign "${prepared.campaign.name}" exported to ${target} (${options.state}, party ${options.party ? 'on' : 'off'})`,
    );
  }

  /** Files under a Library-relative folder, relative to it with forward slashes. */
  private async walk(relative: string): Promise<string[]> {
    const out: string[] = [];
    const root = this.deps.store.resolvePath(relative);
    const visit = async (dir: string, prefix: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.endsWith('.tmp') || e.name.endsWith('.partial')) continue;
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.isDirectory()) await visit(join(dir, e.name), rel);
        else if (e.isFile()) out.push(rel);
      }
    };
    await visit(root, '');
    return out;
  }

  /** Reads a file picked for import and says whether and how it can be imported. */
  async inspect(path: string): Promise<CampaignPackageInfo> {
    const info = await stat(path);
    const base = { path, name: basename(path), sizeBytes: info.size, existing: null };
    let summary: { names: string[]; manifest: unknown };
    try {
      summary = await readZipSummary(path);
    } catch (err) {
      return {
        ...base,
        manifest: null,
        problem: `Not a file Trifold can read (${errorMessage(err)})`,
      };
    }
    const manifest = parseManifest(summary.manifest);
    if (manifest?.kind === 'library') {
      return {
        ...base,
        manifest,
        problem: 'This is a Library backup; restore it from Settings › Backups',
      };
    }
    if (manifest?.kind !== 'campaign' || !summary.names.includes(`${ROOT}/campaign.json`)) {
      return { ...base, manifest, problem: 'Not a Trifold campaign export' };
    }
    if (
      manifest.librarySchemaVersion > LIBRARY_SCHEMA_VERSION ||
      manifest.campaignSchemaVersion > CAMPAIGN_SCHEMA_VERSION
    ) {
      return {
        ...base,
        manifest,
        problem: `Made by a newer Trifold${manifest.appVersion ? ` (${manifest.appVersion})` : ''}; update Trifold to import it`,
      };
    }
    const id = manifest.campaign?.id;
    const existing = id
      ? ((await this.deps.campaigns.list()).find((c) => c.id === id) ?? null)
      : null;
    return { ...base, manifest, existing, problem: null };
  }

  /**
   * Duplicate (DESIGN.md §10 item 5): the campaign copied within this Library, as Import as a
   * copy makes one from its own export: new ids and its own folder, named "… (copy)", with its
   * pictures, creatures and console layout. What ties it to players stays behind: devices and
   * claims (`players.json`, which an export never carries), and each PC's shared sheet with the
   * GM's answers to it.
   */
  async duplicate(campaignId: string): Promise<CampaignPackageResult> {
    const dir = await mkdtemp(join(tmpdir(), 'trifold-duplicate-'));
    try {
      const file = join(dir, 'campaign.trifold-campaign');
      const options = CampaignExportOptions.parse({
        state: 'asIs',
        party: true,
        homebrew: false,
        layout: true,
      });
      await this.exportTo(campaignId, options, file);
      return await this.importFrom(file, 'copy', { duplicate: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async importFrom(
    path: string,
    requested: CampaignPackageMode,
    opts: { duplicate?: boolean } = {},
  ): Promise<CampaignPackageResult> {
    const checked = await this.inspect(path);
    if (checked.problem) throw new Error(checked.problem);
    const existing = checked.existing;
    if (existing && requested === 'new') {
      throw new Error(`${existing.name} is already in this Library: replace it or import a copy`);
    }
    const mode: CampaignPackageMode = !existing && requested === 'replace' ? 'new' : requested;
    const files = await readAllEntries(path);
    const { logger } = this.deps;

    const parse = <T>(name: string, schema: ZodType<T>, kind: FileKind): T | null => {
      try {
        return schema.parse(migrate(kind, JSON.parse(files.get(name)!.toString('utf8'))));
      } catch (err) {
        logger.warn(`campaign import: ${name} skipped: ${errorMessage(err)}`);
        return null;
      }
    };
    const campaign = parse(`${ROOT}/campaign.json`, Campaign, 'campaign');
    if (!campaign) throw new Error('The campaign file in this export could not be read');
    const group = <T extends { id: string }>(
      folder: EntityFolder,
      schema: ZodType<T>,
      kind: FileKind,
    ): T[] =>
      [...files.keys()]
        .filter((n) => n.startsWith(`${ROOT}/${folder}/`) && n.endsWith('.json'))
        .map((n) => {
          const item = parse(n, schema, kind);
          if (item && !ENTITY_ID.test(item.id)) {
            logger.warn(`campaign import: ${n} skipped: its id is not a plain id`);
            return null;
          }
          return item;
        })
        .filter((x): x is T => x !== null);
    let parts: CampaignParts = {
      campaign,
      pcs: group('pcs', PCCard, 'pc'),
      encounters: group('encounters', Encounter, 'encounter'),
      adventures: group('adventures', Adventure, 'adventure'),
      notes: group('notes', Note, 'note'),
      npcs: group('npcs', NPC, 'npc'),
      scenes: group('scenes', Scene, 'scene'),
      // Exports from before counters (ADR 0019) have no counters folder.
      counters: group('counters', CampaignCounter, 'counter'),
      timers: group('timers', CampaignTimer, 'timer'),
      pinnedRolls: group('pinnedRolls', PinnedRoll, 'pinnedRoll'),
      // Exports from before the session log (ADR 0040) have no sessions folder.
      sessions: group('sessions', Session, 'session'),
    };

    // The campaign's creatures (ADR 0035): a copy gives them new ids, swapped wherever the
    // campaign names them, as withNewIds does for everything else.
    const oldSource = campaignSourceId(parts.campaign.slug);
    let creatures: CompendiumRecord[] = [];
    for (const name of files.keys()) {
      if (!name.startsWith(`${ROOT}/${CREATURES}/`) || !name.endsWith('.json')) continue;
      const record = parse(name, CompendiumRecord, 'record');
      if (record && RECORD_ID.test(record.id)) creatures.push(record);
    }
    if (mode === 'copy' && creatures.length) {
      const renamed = new Map(creatures.map((r) => [r.id, `creature:${r.kind}:${ulid()}`]));
      parts = swapStrings(parts, renamed);
      creatures = creatures.map((r) => ({ ...r, id: renamed.get(r.id)! }));
    }

    let safety: string | null = null;
    let slug: string;
    // The table's devices, claims and settings are the GM's own and no export carries them: a
    // Replace keeps them, so players need not pick their characters again.
    let players: PlayersFile | null = null;
    if (mode === 'replace' && existing) {
      safety = (await this.deps.backups?.create('preRestore'))?.name ?? null;
      slug = existing.slug;
      players = await this.deps.store
        .readJson(`campaigns/${slug}/${PLAYERS_FILE}`, PlayersFile, 'players')
        .catch(() => null);
      await rm(this.deps.store.resolvePath(`campaigns/${slug}`), { recursive: true, force: true });
    } else {
      if (mode === 'copy') {
        parts = withNewIds(parts, ulid);
        parts = {
          ...parts,
          campaign: { ...parts.campaign, name: `${parts.campaign.name} (copy)` },
        };
      }
      slug = await this.deps.campaigns.freeSlug(parts.campaign.name);
    }
    if (opts.duplicate) {
      // A duplicate starts with no players: their shared sheets and the answers to them stay.
      parts = {
        ...parts,
        pcs: parts.pcs.map(({ playerSheet: _sheet, approvals: _answers, ...pc }) => pc),
      };
    }
    parts = { ...parts, campaign: { ...parts.campaign, slug } };
    // References to the creatures follow the campaign to its folder's source id.
    const newSource = campaignSourceId(slug);
    if (newSource !== oldSource) parts = swapStrings(parts, new Map([[oldSource, newSource]]));

    const { store } = this.deps;
    const dir = `campaigns/${slug}`;
    for (const sub of CAMPAIGN_LAYOUT) {
      await mkdir(store.resolvePath(`${dir}/${sub}`), { recursive: true });
    }
    // `campaign.json` is written last. A folder without it is not a campaign, so an import cut
    // short (Trifold closed, the disk full) leaves nothing that looks like one: written first,
    // it left a campaign with its records and no pictures, which nothing would ever complete.
    for (const { folder } of ENTITIES) {
      for (const item of parts[folder])
        await store.writeJson(`${dir}/${folder}/${entityFile(item.id)}`, item);
    }
    for (const [name, data] of files) {
      const media = MEDIA.find((m) => name.startsWith(`${ROOT}/${m}/`));
      if (!media || name.split('/').includes('..')) continue;
      // resolvePath refuses anything that would leave the Library.
      await writeFileAtomic(store.resolvePath(`${dir}/${name.slice(ROOT.length + 1)}`), data);
    }
    for (const record of creatures) {
      await store.writeJson(`${dir}/${CREATURES}/${homebrewFile(record.id)}`, {
        ...record,
        sourceId: newSource,
      });
    }
    if (players) {
      // A claim or a lock on a character the new copy does not have goes with the character.
      const here = new Set([
        ...parts.pcs.map((pc) => `pc:${pc.id}`),
        ...parts.npcs.map((npc) => `npc:${npc.id}`),
      ]);
      await store.writeJson(`${dir}/${PLAYERS_FILE}`, {
        ...players,
        claims: players.claims.filter((c) => here.has(`${c.creatureKind}:${c.creatureId}`)),
        movement: {
          ...players.movement,
          creatures: players.movement.creatures.filter((key) => here.has(key)),
        },
      });
    }
    await store.writeJson(`${dir}/campaign.json`, parts.campaign);

    let homebrewAdded = 0;
    let homebrewKept = 0;
    for (const name of files.keys()) {
      if (!name.startsWith('homebrew/') || !name.endsWith('.json')) continue;
      const record = parse(name, CompendiumRecord, 'record');
      if (!record || record.sourceId !== HOMEBREW_SOURCE_ID || !RECORD_ID.test(record.id)) continue;
      const mine = await this.deps.homebrew.get(record.id);
      if (mine) {
        if (JSON.stringify(mine) !== JSON.stringify(record)) homebrewKept += 1;
        continue;
      }
      await store.writeJson(`homebrew/${homebrewFile(record.id)}`, record);
      homebrewAdded += 1;
    }

    // Creature art (ADR 0033): added where this Library has none; its own art is kept.
    let artAdded = 0;
    for (const [name, data] of files) {
      const match = /^art\/([a-z]+)\/([^/]+)\.png$/.exec(name);
      if (!match) continue;
      const kind = RecordKind.safeParse(match[1]);
      if (!kind.success || !ART_KEY.test(match[2]!)) continue;
      const path = creatureArtPath(kind.data, match[2]!);
      if (await isFile(store.resolvePath(path))) continue;
      await store.writeBytes(path, data);
      artAdded += 1;
    }

    if (files.has(LAYOUT)) {
      // A layout is not a versioned file of its own: it is validated as part of library.json.
      let layout: ShellLayout | null = null;
      try {
        layout = ShellLayout.parse(JSON.parse(files.get(LAYOUT)!.toString('utf8')));
      } catch (err) {
        logger.warn(`campaign import: layout skipped: ${errorMessage(err)}`);
      }
      if (layout) {
        const imported = layout;
        // Read when its turn comes: the console may be saving its own layout meanwhile.
        await store.updateSettings(({ workspace }) => ({
          workspace: { ...workspace, consoles: { ...workspace.consoles, [slug]: imported } },
        }));
      }
    }

    let unresolved = 0;
    for (const ref of recordRefsIn(parts)) {
      // Bundled records are always there; the campaign's own creatures came in with it.
      if (isBundledSource(ref.sourceId) || isCampaignSource(ref.sourceId)) continue;
      const found =
        ref.sourceId === HOMEBREW_SOURCE_ID
          ? (await this.deps.homebrew.get(ref.recordId)) !== null
          : this.deps.hasRecord(ref);
      if (!found) unresolved += 1;
    }

    const summary = (await this.deps.campaigns.list()).find((c) => c.id === parts.campaign.id);
    if (!summary) throw new Error('The imported campaign could not be read back');
    logger.info(
      `campaign "${summary.name}" ${opts.duplicate ? 'duplicated' : `imported (${mode})`} into ${dir}: ${homebrewAdded} homebrew added, ${homebrewKept} kept, ${artAdded} creature art added, ${unresolved} unresolved`,
    );
    return { campaign: summary, mode, homebrewAdded, homebrewKept, artAdded, unresolved, safety };
  }
}

/** Every string in `value` that is a key of `map` replaced by its value, at any depth. */
function swapStrings<T>(value: T, map: ReadonlyMap<string, string>): T {
  const swap = (v: unknown): unknown => {
    if (typeof v === 'string') return map.get(v) ?? v;
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, swap(child)]));
    }
    return v;
  };
  return swap(value) as T;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
