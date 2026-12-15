import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, posix } from 'node:path';
import { ulid } from 'ulid';
import type { ZodType } from 'zod';
import {
  addFileLazily,
  eachEntry,
  newerThanThisApp,
  newZip,
  walkFiles,
  writeZipTo,
} from '../zipWrite';
import type {
  BackupManifest,
  CampaignExportPreview,
  CampaignPackageInfo,
  CampaignPackageMode,
  CampaignPackageResult,
  CampaignSummary,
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
  CAMPAIGN_ENTITIES,
  CAMPAIGN_SCHEMA_VERSION,
  Campaign,
  CampaignExportOptions,
  CompendiumRecord,
  LIBRARY_SCHEMA_VERSION,
  migrate,
  PlayersFile,
  RecordKind,
  ShellLayout,
  type CampaignEntityFolder,
  type FileKind,
  type RecordRef,
} from '@trifold/schema';
import { parseManifest, readZipSummary, type BackupService } from '../backups';
import { ART_KEY, creatureArtPath } from '../artPaths';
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
/**
 * What the table and the players wrote in a campaign's folder and no export carries: its
 * conversations with their pictures (ADR 0103) and what players changed on their PCs (ADR 0093).
 * A Replace (and putting the sample back as shipped, ADR 0104) leaves them where they are, as it
 * keeps the players' claims, so the campaign's id still finds them.
 */
const KEPT_ON_REPLACE: ReadonlySet<string> = new Set(['messages', 'sheet-notices.json']);
/** The campaign's own creatures (ADR 0035): exported as files, imported with their ids fixed up. */
const CREATURES = 'creatures';
/**
 * An entity's id as a file may give it: Trifold writes ULIDs, and the sample campaign and older
 * imports use short plain names. An id is the entity's file name on import, so one that is
 * anything else (a path, most of all) is skipped like any other entry that does not read.
 */
const ENTITY_ID = /^[0-9A-Za-z_-]{1,128}$/;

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
export async function readAllEntries(
  zipPath: string,
  maxBytes?: number,
): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  let declared = 0;
  let read = 0;
  await eachEntry(zipPath, async (entry, open) => {
    if (/\/$/.test(entry.fileName)) return;
    declared += entry.uncompressedSize;
    if (maxBytes !== undefined && declared > maxBytes) throw new ZipTooLarge();
    const stream = await open();
    const bytes = await new Promise<Buffer>((done, fail) => {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => {
        read += c.length;
        if (maxBytes !== undefined && read > maxBytes) {
          stream.destroy();
          return fail(new ZipTooLarge());
        }
        chunks.push(c);
      });
      stream.on('error', fail);
      stream.on('end', () => done(Buffer.concat(chunks)));
    });
    out.set(posix.normalize(entry.fileName), bytes);
  });
  return out;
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

/** How a campaign file is imported, beyond its mode. */
export interface ImportOptions {
  /** Duplicate in this Library: the copy keeps no players' sheets. */
  duplicate?: boolean;
  /** New ids, each from the file's (the sample campaign's own, ADR 0016). */
  ids?: (old: string) => string;
  /** The campaign a Replace replaces, when it is not the one with the file's id. */
  existing?: CampaignPackageInfo['existing'];
}

/**
 * `.trifold-campaign` files (ADR 0015): one campaign, its media, the homebrew it uses and,
 * optionally, its console layout, in a zip with a `kind: "campaign"` manifest. Imported sources
 * are never included; the campaign keeps its references by key.
 */
export class CampaignPackager {
  constructor(private readonly deps: CampaignPackagerDeps) {}

  /** The Library's campaigns, as an import finds what it would replace. */
  campaigns(): Promise<CampaignSummary[]> {
    return this.deps.campaigns.list();
  }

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
    const zip = newZip();
    const json = (path: string, value: unknown) =>
      zip.addBuffer(Buffer.from(JSON.stringify(value, null, 2)), path);

    json(`${ROOT}/campaign.json`, prepared.campaign);
    for (const { folder } of CAMPAIGN_ENTITIES) {
      for (const item of prepared[folder]) json(`${ROOT}/${folder}/${item.id}.json`, item);
    }

    const skip = new Set(filesOnlyLeftOutPcsUse(parts, prepared));
    for (const media of [...MEDIA, CREATURES]) {
      const root = this.deps.store.resolvePath(`campaigns/${slug}/${media}`);
      for (const rel of await walkFiles(root, { quiet: true })) {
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
    if (newerThanThisApp(manifest)) {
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
   * Duplicate (DESIGN.md §6.3): the campaign copied within this Library, as Import as a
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
    opts: ImportOptions = {},
  ): Promise<CampaignPackageResult> {
    const checked = await this.inspect(path);
    if (checked.problem) throw new Error(checked.problem);
    const existing = opts.existing !== undefined ? opts.existing : checked.existing;
    if (existing && requested === 'new') {
      throw new Error(`${existing.name} is already in this Library: replace it or import a copy`);
    }
    const mode: CampaignPackageMode = !existing && requested === 'replace' ? 'new' : requested;
    const files = await readAllEntries(path);
    const { logger } = this.deps;

    const contents = readPackage(files, (message) => logger.warn(message));
    const plan = await this.planTarget(contents, mode, existing, opts);
    const dir = `campaigns/${plan.slug}`;
    await this.writeCampaign(plan, files);
    const { homebrewAdded, homebrewKept, homebrewSkipped } = await this.addHomebrew(files);
    const skipped = contents.skipped + homebrewSkipped;
    const artAdded = await this.addArt(files);
    await this.applyLayout(files, plan.slug);
    const unresolved = await this.countUnresolved(plan.parts);

    const summary = (await this.deps.campaigns.list()).find((c) => c.id === plan.parts.campaign.id);
    if (!summary) throw new Error('The imported campaign could not be read back');
    logger.info(
      `campaign "${summary.name}" ${opts.duplicate ? 'duplicated' : `imported (${mode})`} into ${dir}: ${homebrewAdded} homebrew added, ${homebrewKept} kept, ${artAdded} creature art added, ${unresolved} unresolved`,
    );
    return {
      campaign: summary,
      mode,
      homebrewAdded,
      homebrewKept,
      artAdded,
      unresolved,
      skipped,
      safety: plan.safety,
    };
  }

  /**
   * Where an import goes and what it writes there: the folder (the existing one for a Replace,
   * after a safety backup, else a free one), the parts with new ids for a copy and every
   * reference to the campaign's creatures following its folder, and for a Replace the table's
   * players file to keep. Writes nothing but the safety backup.
   */
  private async planTarget(
    contents: PackageContents,
    mode: CampaignPackageMode,
    existing: CampaignPackageInfo['existing'],
    opts: ImportOptions,
  ): Promise<ImportPlan> {
    let { parts, creatures } = contents;
    // The campaign's creatures (ADR 0035): a copy gives them new ids, swapped wherever the
    // campaign names them, as withNewIds does for everything else.
    const oldSource = campaignSourceId(parts.campaign.slug);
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
    const replacing = mode === 'replace' && existing !== null;
    if (replacing) {
      safety = (await this.deps.backups?.create('preRestore'))?.name ?? null;
      slug = existing.slug;
      players = await this.deps.store
        .readJson(`campaigns/${slug}/${PLAYERS_FILE}`, PlayersFile, 'players')
        .catch(() => null);
    } else {
      if (mode === 'copy') {
        parts = withNewIds(parts, () => ulid());
        parts = {
          ...parts,
          campaign: { ...parts.campaign, name: `${parts.campaign.name} (copy)` },
        };
      }
      slug = await this.deps.campaigns.freeSlug(parts.campaign.name);
    }
    // Ids of this Library's own (the sample campaign's, ADR 0016), in place of the file's.
    if (opts.ids && mode !== 'copy') parts = withNewIds(parts, opts.ids);
    if (opts.duplicate) {
      // A duplicate starts with no players: their shared sheets and the answers to them stay.
      parts = {
        ...parts,
        pcs: parts.pcs.map(({ playerSheet: _sheet, approvals: _answers, ...pc }) => pc),
      };
    }
    // A campaign arrives in the list, archived where it came from or not (DESIGN.md §6.3): the
    // GM who just imported or duplicated it is looking for it.
    const { archived: _archived, ...campaign } = parts.campaign;
    parts = { ...parts, campaign: { ...campaign, slug } };
    // References to the creatures follow the campaign to its folder's source id.
    const newSource = campaignSourceId(slug);
    if (newSource !== oldSource) parts = swapStrings(parts, new Map([[oldSource, newSource]]));
    return { parts, creatures, slug, newSource, replacing, players, safety };
  }

  /** Writes the campaign's folder: for a Replace, in place of the one there. */
  private async writeCampaign(plan: ImportPlan, files: ReadonlyMap<string, Buffer>): Promise<void> {
    const { store } = this.deps;
    const { parts, players } = plan;
    const dir = `campaigns/${plan.slug}`;
    if (plan.replacing) {
      // Everything the package brings is replaced; what only the table wrote stays.
      const entries = await readdir(store.resolvePath(dir)).catch(() => [] as string[]);
      for (const name of entries) {
        if (!KEPT_ON_REPLACE.has(name)) await store.removeDir(`${dir}/${name}`);
      }
    }
    for (const sub of CAMPAIGN_LAYOUT) {
      await mkdir(store.resolvePath(`${dir}/${sub}`), { recursive: true });
    }
    // `campaign.json` is written last. A folder without it is not a campaign, so an import cut
    // short (Trifold closed, the disk full) leaves nothing that looks like one: written first,
    // it left a campaign with its records and no pictures, which nothing would ever complete.
    for (const { folder } of CAMPAIGN_ENTITIES) {
      for (const item of parts[folder])
        await store.writeJson(`${dir}/${folder}/${entityFile(item.id)}`, item);
    }
    for (const [name, data] of files) {
      const media = MEDIA.find((m) => name.startsWith(`${ROOT}/${m}/`));
      if (!media || name.split('/').includes('..')) continue;
      // resolvePath refuses anything that would leave the Library.
      await store.writeBytes(`${dir}/${name.slice(ROOT.length + 1)}`, data);
    }
    for (const record of plan.creatures) {
      await store.writeJson(`${dir}/${CREATURES}/${homebrewFile(record.id)}`, {
        ...record,
        sourceId: plan.newSource,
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
  }

  /** The export's homebrew, added where this Library lacks it; the DM's own copies are kept. */
  private async addHomebrew(
    files: ReadonlyMap<string, Buffer>,
  ): Promise<{ homebrewAdded: number; homebrewKept: number; homebrewSkipped: number }> {
    let homebrewAdded = 0;
    let homebrewKept = 0;
    let homebrewSkipped = 0;
    for (const name of files.keys()) {
      if (!name.startsWith('homebrew/') || !name.endsWith('.json')) continue;
      const record = parseEntry(files, name, CompendiumRecord, 'record', (message) => {
        homebrewSkipped += 1;
        this.deps.logger.warn(message);
      });
      if (!record || record.sourceId !== HOMEBREW_SOURCE_ID || !RECORD_ID.test(record.id)) continue;
      const mine = await this.deps.homebrew.get(record.id);
      if (mine) {
        if (JSON.stringify(mine) !== JSON.stringify(record)) homebrewKept += 1;
        continue;
      }
      const path = `homebrew/${homebrewFile(record.id)}`;
      // There but not read: a newer Trifold's or a damaged file, kept as the DM's own.
      if (await present(this.deps.store.resolvePath(path))) {
        homebrewKept += 1;
        continue;
      }
      await this.deps.store.writeJson(path, record);
      homebrewAdded += 1;
    }
    return { homebrewAdded, homebrewKept, homebrewSkipped };
  }

  /** Creature art (ADR 0033): added where this Library has none; its own art is kept. */
  private async addArt(files: ReadonlyMap<string, Buffer>): Promise<number> {
    const { store } = this.deps;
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
    return artAdded;
  }

  /** The export's console layout, if it carries one, as the layout of the campaign at `slug`. */
  private async applyLayout(files: ReadonlyMap<string, Buffer>, slug: string): Promise<void> {
    if (!files.has(LAYOUT)) return;
    // A layout is not a versioned file of its own: it is validated as part of library.json.
    let layout: ShellLayout | null = null;
    try {
      layout = ShellLayout.parse(JSON.parse(files.get(LAYOUT)!.toString('utf8')));
    } catch (err) {
      this.deps.logger.warn(`campaign import: layout skipped: ${errorMessage(err)}`);
    }
    if (layout) {
      const imported = layout;
      // Read when its turn comes: the console may be saving its own layout meanwhile.
      await this.deps.store.updateSettings(({ workspace }) => ({
        workspace: { ...workspace, consoles: { ...workspace.consoles, [slug]: imported } },
      }));
    }
  }

  /** References in the campaign to records this Library does not have. */
  private async countUnresolved(parts: CampaignParts): Promise<number> {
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
    return unresolved;
  }
}

/** What a campaign export holds, as read: its parts and its own creatures. */
interface PackageContents {
  parts: CampaignParts;
  creatures: CompendiumRecord[];
  /** Entries left out because they did not read: damaged, or from a newer Trifold. */
  skipped: number;
}

/** True when there is a file or folder at `path`. */
async function present(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Where and what an import writes (`CampaignPackager.planTarget`). */
interface ImportPlan {
  parts: CampaignParts;
  creatures: CompendiumRecord[];
  /** The campaign's folder name, and its creatures' source id from it. */
  slug: string;
  newSource: string;
  /** Replace: the folder exists and is removed before the import is written. */
  replacing: boolean;
  /** Replace: the table's players file, kept. */
  players: PlayersFile | null;
  /** Replace: the backup made first. */
  safety: string | null;
}

/** One entry of an export, migrated and validated; null (and a warning) when it does not read. */
function parseEntry<T>(
  files: ReadonlyMap<string, Buffer>,
  name: string,
  schema: ZodType<T>,
  kind: FileKind,
  warn: (message: string) => void,
): T | null {
  try {
    return schema.parse(migrate(kind, JSON.parse(files.get(name)!.toString('utf8'))));
  } catch (err) {
    warn(`campaign import: ${name} skipped: ${errorMessage(err)}`);
    return null;
  }
}

/**
 * The campaign in an export's files: the campaign, every entity it holds and its own creatures,
 * each migrated and validated. An entry that does not read is skipped with a warning; only an
 * unreadable campaign file throws. Reads nothing from disk.
 */
export function readPackage(
  files: ReadonlyMap<string, Buffer>,
  warnOne: (message: string) => void,
): PackageContents {
  let skipped = 0;
  const warn = (message: string) => {
    skipped += 1;
    warnOne(message);
  };
  const campaign = parseEntry(files, `${ROOT}/campaign.json`, Campaign, 'campaign', warn);
  if (!campaign) throw new Error('The campaign file in this export could not be read');
  const group = <T extends { id: string }>(
    folder: CampaignEntityFolder,
    schema: ZodType<T>,
    kind: FileKind,
  ): T[] =>
    [...files.keys()]
      .filter((n) => n.startsWith(`${ROOT}/${folder}/`) && n.endsWith('.json'))
      .map((n) => {
        const item = parseEntry(files, n, schema, kind, warn);
        if (item && !ENTITY_ID.test(item.id)) {
          warn(`campaign import: ${n} skipped: its id is not a plain id`);
          return null;
        }
        return item;
      })
      .filter((x): x is T => x !== null);
  // Exports from before counters (ADR 0019) or the session log (ADR 0040) have no folder for
  // them: their groups come out empty.
  const entities = Object.fromEntries(
    CAMPAIGN_ENTITIES.map(({ folder, schema, kind }) => [
      folder,
      group(folder, schema as ZodType<{ id: string }>, kind),
    ]),
  ) as Omit<CampaignParts, 'campaign'>;
  const parts: CampaignParts = { campaign, ...entities };

  const creatures: CompendiumRecord[] = [];
  for (const name of files.keys()) {
    if (!name.startsWith(`${ROOT}/${CREATURES}/`) || !name.endsWith('.json')) continue;
    const record = parseEntry(files, name, CompendiumRecord, 'record', warn);
    if (record && RECORD_ID.test(record.id)) creatures.push(record);
  }
  return { parts, creatures, skipped };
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
