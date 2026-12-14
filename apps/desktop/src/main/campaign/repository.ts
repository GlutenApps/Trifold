import { mkdir, readdir, stat } from 'node:fs/promises';
import { ulid } from 'ulid';
import type { ZodType } from 'zod';
import type { CampaignBundle, CampaignSummary } from '@trifold/api';
import { carriedOut, normalizeKey, sortByOrder, sortCounters } from '@trifold/rules';
import {
  Adventure,
  CAMPAIGN_SCHEMA_VERSION,
  PC_SCHEMA_VERSION,
  Campaign,
  CampaignCounter,
  CampaignTimer,
  CombatState,
  Encounter,
  Note,
  NPC,
  nowIso,
  PCCard,
  PinnedRoll,
  Session,
  Scene,
  type CampaignEntityFolder,
  type EncounterResult,
  errorMessage,
} from '@trifold/schema';
import type { LibraryStore } from '../library/LibraryStore';
import type { Logger } from '../log';

/**
 * The campaign folder on disk (DESIGN.md §5.2, DATA-FORMATS.md §5.4): `campaigns/<slug>/` with
 * `campaign.json` and one JSON file per PC card, encounter, adventure, note, NPC, scene, counter,
 * timer, pinned roll and session. This module owns the folder, the open-campaign state, PC cards
 * and encounters, including what a finished fight writes back to cards and NPCs (ADR 0012);
 * `CampaignEntities` handles the other kinds through the helpers here. Reads validate and
 * migrate; writes go through `LibraryStore`, so they are atomic, and so do deletes.
 */

/**
 * The entity folders CampaignEntities writes through the helpers here: all of them but PC cards
 * and encounters, which this module handles itself.
 */
export type EntityFolder = Exclude<CampaignEntityFolder, 'pcs' | 'encounters'>;

/** Sub-folders of every campaign (DATA-FORMATS.md §5.4). */
export const CAMPAIGN_LAYOUT = [
  'adventures',
  'notes',
  'npcs',
  'pcs',
  'encounters',
  'scenes',
  'counters',
  'timers',
  'pinnedRolls',
  'sessions',
  'images',
  'tokens',
];

/**
 * The folder name for a campaign: `normalizeKey(name)` with spaces as hyphens, or `campaign`
 * when nothing survives. Uniqueness is `freeSlug`'s job (it appends `-2`, `-3` and so on).
 */
function slugify(name: string): string {
  const base = normalizeKey(name).replace(/\s+/g, '-');
  return base || 'campaign';
}

/**
 * `<id>.json`, an entity's file name inside its folder. An id is a name, never a path: one with
 * a separator, or `.` or `..`, would name a file somewhere else in the Library, so it is refused
 * here whatever its origin (the console, a player at the table, an imported file).
 */
export function entityFile(id: string): string {
  if (!id || id === '.' || id === '..' || /[/\\\0]/.test(id)) throw new Error('Bad id');
  return `${id}.json`;
}

/**
 * What every save stamps on an entity: its own id or a new one, when it was made (now, for a
 * new one) and when it was last changed (now).
 */
export function stamped(input: { id: string; createdAt: string }): {
  id: string;
  createdAt: string;
  updatedAt: string;
} {
  return { id: input.id || ulid(), createdAt: input.createdAt || nowIso(), updatedAt: nowIso() };
}

/**
 * One campaign is open at a time (`current`, for this run only: every launch starts on the
 * Library, ADR 0079); any campaign can be
 * read with `bundleOf`, which is what export uses. Entity lists come back sorted (PCs and NPCs
 * by name, encounters newest first, adventures and scenes by `order`, notes in tree order).
 */
export class CampaignRepository {
  private currentSlug: string | null = null;
  private currentCampaignId: string | null = null;

  constructor(
    private readonly store: LibraryStore,
    private readonly logger: Logger,
  ) {}

  get current(): string | null {
    return this.currentSlug;
  }

  /** The open campaign's id (ADR 0036: what a source limited to some campaigns checks). */
  get currentId(): string | null {
    return this.currentCampaignId;
  }

  private dir(slug: string, ...rest: string[]): string {
    return ['campaigns', slug, ...rest].join('/');
  }

  private async listDir(relative: string): Promise<string[]> {
    try {
      return await readdir(this.store.resolvePath(relative));
    } catch {
      return [];
    }
  }

  private async readAll<T>(
    relative: string,
    schema: ZodType<T>,
    kind:
      | 'pc'
      | 'encounter'
      | 'adventure'
      | 'note'
      | 'npc'
      | 'scene'
      | 'counter'
      | 'timer'
      | 'pinnedRoll'
      | 'session',
  ): Promise<T[]> {
    const out: T[] = [];
    for (const file of await this.listDir(relative)) {
      if (!file.endsWith('.json')) continue;
      try {
        out.push(await this.store.readJson(`${relative}/${file}`, schema, kind));
      } catch (err) {
        this.logger.warn(`${relative}/${file} skipped: ${errorMessage(err)}`);
      }
    }
    return out;
  }

  /**
   * One campaign's own file, validated and migrated. Its slug is its folder's name, whatever the
   * file says: a folder renamed or copied in the file manager keeps its creatures, layout and
   * sweep with it, and the next save writes the folder's name into the file.
   */
  private async readCampaign(slug: string): Promise<Campaign> {
    const campaign = await this.store.readJson(
      this.dir(slug, 'campaign.json'),
      Campaign,
      'campaign',
    );
    return campaign.slug === slug ? campaign : { ...campaign, slug };
  }

  async list(): Promise<CampaignSummary[]> {
    const summaries: CampaignSummary[] = [];
    const found = await this.allCampaigns({
      foldersOnly: true,
      onSkip: (slug, err) =>
        this.logger.warn(`campaign folder ${slug} skipped: ${errorMessage(err)}`),
    });
    for (const { slug, campaign } of found) {
      const pcs = (await this.listDir(this.dir(slug, 'pcs'))).filter((f) =>
        f.endsWith('.json'),
      ).length;
      const encounters = (await this.listDir(this.dir(slug, 'encounters'))).filter((f) =>
        f.endsWith('.json'),
      ).length;
      summaries.push({
        id: campaign.id,
        name: campaign.name,
        slug,
        updatedAt: campaign.updatedAt,
        pcCount: pcs,
        encounterCount: encounters,
        preferredEdition: campaign.preferredEdition === '2014' ? '2014' : '2024',
        ...(campaign.cover ? { cover: campaign.cover } : {}),
        ...(campaign.archived ? { archived: true as const } : {}),
      });
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** A folder name for a new campaign called `name` that no campaign uses yet. */
  async freeSlug(name: string): Promise<string> {
    const existing = new Set(await this.listDir('campaigns'));
    let slug = slugify(name);
    for (let n = 2; existing.has(slug); n += 1) slug = `${slugify(name)}-${n}`;
    return slug;
  }

  async create(name: string): Promise<CampaignBundle> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('A campaign needs a name');
    const slug = await this.freeSlug(trimmed);
    const now = nowIso();
    const campaign = Campaign.parse({
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: ulid(),
      name: trimmed,
      slug,
      createdAt: now,
      updatedAt: now,
    });
    await mkdir(this.store.resolvePath(this.dir(slug)), { recursive: true });
    await Promise.all(
      CAMPAIGN_LAYOUT.map((d) =>
        mkdir(this.store.resolvePath(this.dir(slug, d)), { recursive: true }),
      ),
    );
    await this.store.writeJson(this.dir(slug, 'campaign.json'), campaign);
    this.logger.info(`campaign "${trimmed}" created at campaigns/${slug}`);
    return this.open(campaign.id);
  }

  /** The folder of a campaign, by id (or by slug). */
  async slugFor(campaignId: string): Promise<string> {
    // A campaign.json that cannot be read is not the one asked for: allCampaigns skips it.
    const found = (await this.allCampaigns()).find(
      ({ campaign }) => campaign.id === campaignId || campaign.slug === campaignId,
    );
    if (!found) throw new Error(`Campaign ${campaignId} not found`);
    return found.slug;
  }

  async open(campaignId: string): Promise<CampaignBundle> {
    const slug = await this.slugFor(campaignId);
    this.currentSlug = slug;
    const bundle = await this.bundle();
    this.currentCampaignId = bundle.campaign.id;
    return bundle;
  }

  async close(): Promise<void> {
    this.currentSlug = null;
    this.currentCampaignId = null;
  }

  /** Deletes the campaign folder and everything in it; closes it first when it is open. */
  async remove(campaignId: string): Promise<void> {
    const slug = await this.slugFor(campaignId);
    if (this.currentSlug === slug) await this.close();
    await this.store.removeDir(this.dir(slug));
    this.logger.info(`campaign folder campaigns/${slug} deleted`);
  }

  private requireSlug(): string {
    if (!this.currentSlug) throw new Error('No campaign is open');
    return this.currentSlug;
  }

  async bundle(): Promise<CampaignBundle> {
    return this.bundleOf(this.requireSlug());
  }

  /** Any campaign, open or not: what export reads. */
  async bundleOf(slug: string): Promise<CampaignBundle> {
    const campaign = await this.readCampaign(slug);
    const pcs = (await this.readAll(this.dir(slug, 'pcs'), PCCard, 'pc')).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const encounters = (
      await this.readAll(this.dir(slug, 'encounters'), Encounter, 'encounter')
    ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const adventures = (
      await this.readAll(this.dir(slug, 'adventures'), Adventure, 'adventure')
    ).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const notes = await this.readNotes(slug, adventures);
    const npcs = (await this.readAll(this.dir(slug, 'npcs'), NPC, 'npc')).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const scenes = await this.readScenes(slug);
    const counters = sortCounters(
      await this.readAll(this.dir(slug, 'counters'), CampaignCounter, 'counter'),
    );
    const timers = sortByOrder(
      await this.readAll(this.dir(slug, 'timers'), CampaignTimer, 'timer'),
    );
    const pinnedRolls = await this.readPinnedRolls(slug);
    const sessions = await this.readSessions(slug);
    return {
      campaign,
      pcs,
      encounters,
      adventures,
      notes,
      npcs,
      scenes,
      counters,
      timers,
      pinnedRolls,
      sessions,
    };
  }

  /** The open campaign's notes in list order. */
  async notes(): Promise<Note[]> {
    const slug = this.requireSlug();
    return this.readNotes(
      slug,
      await this.readAll(this.dir(slug, 'adventures'), Adventure, 'adventure'),
    );
  }

  /** The open campaign's counters in list order (ADR 0019). */
  async counters(): Promise<CampaignCounter[]> {
    const slug = this.requireSlug();
    return sortCounters(await this.readAll(this.dir(slug, 'counters'), CampaignCounter, 'counter'));
  }

  /** The open campaign's timers in list order (ADR 0021). */
  async timers(): Promise<CampaignTimer[]> {
    const slug = this.requireSlug();
    return sortByOrder(await this.readAll(this.dir(slug, 'timers'), CampaignTimer, 'timer'));
  }

  /** A campaign's pinned rolls, in the order they were pinned. */
  private async readPinnedRolls(slug: string): Promise<PinnedRoll[]> {
    return (await this.readAll(this.dir(slug, 'pinnedRolls'), PinnedRoll, 'pinnedRoll')).sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  /** A campaign's sessions, newest first (ADR 0040). */
  private async readSessions(slug: string): Promise<Session[]> {
    return (await this.readAll(this.dir(slug, 'sessions'), Session, 'session')).sort(
      (a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id),
    );
  }

  /** The open campaign's scenes in tree order. */
  async scenes(): Promise<Scene[]> {
    return this.readScenes(this.requireSlug());
  }

  /** A campaign's scenes by `order`, then in the order they were made. */
  private async readScenes(slug: string): Promise<Scene[]> {
    return (await this.readAll(this.dir(slug, 'scenes'), Scene, 'scene')).sort(
      (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
    );
  }

  private async readNotes(slug: string, adventures: readonly Adventure[]): Promise<Note[]> {
    // Notes read by their `order`, then in the order they were written (for imports, the file's
    // order). Notes saved in the same millisecond fall back to their place in an adventure, then
    // to the ULID.
    const adventureRank = new Map(adventures.flatMap((a) => a.noteIds).map((id, i) => [id, i]));
    const rank = (id: string) => adventureRank.get(id) ?? Number.MAX_SAFE_INTEGER;
    return (await this.readAll(this.dir(slug, 'notes'), Note, 'note')).sort(
      (a, b) =>
        a.order - b.order ||
        a.createdAt.localeCompare(b.createdAt) ||
        rank(a.id) - rank(b.id) ||
        a.id.localeCompare(b.id),
    );
  }

  /** Changes the open campaign's own file. The slug is the one open when this is called. */
  updateCampaign(patch: Partial<Campaign>): Promise<Campaign> {
    return this.updateCampaignOf(this.requireSlug(), () => patch);
  }

  /**
   * Every campaign's own file, with its folder, in the order the folders list. A folder whose
   * campaign.json cannot be read is not a campaign: it is skipped, and told to `onSkip`. With
   * `foldersOnly`, an entry of campaigns/ that is not a folder is passed over without a word.
   */
  async allCampaigns(
    options: { foldersOnly?: boolean; onSkip?: (slug: string, err: unknown) => void } = {},
  ): Promise<Array<{ slug: string; campaign: Campaign }>> {
    const out: Array<{ slug: string; campaign: Campaign }> = [];
    for (const slug of await this.listDir('campaigns')) {
      try {
        if (options.foldersOnly) {
          const info = await stat(this.store.resolvePath(this.dir(slug)));
          if (!info.isDirectory()) continue;
        }
        const campaign = await this.readCampaign(slug);
        out.push({ slug, campaign });
      } catch (err) {
        options.onSkip?.(slug, err);
      }
    }
    return out;
  }

  /** Each campaign's changes to its own file, in the order they came. */
  private readonly campaignQueues = new Map<string, Promise<unknown>>();

  /**
   * Changes one campaign's own file, open or not. Resolves to the written campaign. Changes to
   * one campaign run one at a time, each reading the file the one before wrote: every entity
   * save touches campaign.json, and one that had read the old file could write it back over a
   * change made meanwhile (a renamed campaign, a shared book, a new cover).
   */
  updateCampaignOf(
    slug: string,
    change: (campaign: Campaign) => Partial<Campaign>,
  ): Promise<Campaign> {
    const run = (this.campaignQueues.get(slug) ?? Promise.resolve()).then(async () => {
      const current = await this.readCampaign(slug);
      const next = Campaign.parse({
        ...current,
        ...change(current),
        id: current.id,
        slug: current.slug,
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        updatedAt: nowIso(),
      });
      await this.store.writeJson(this.dir(slug, 'campaign.json'), next);
      return next;
    });
    // A failed change fails only its own caller; the next still runs.
    const tail = run.catch(() => undefined);
    this.campaignQueues.set(slug, tail);
    void tail.then(() => {
      if (this.campaignQueues.get(slug) === tail) this.campaignQueues.delete(slug);
    });
    return run;
  }

  async touch(): Promise<void> {
    await this.updateCampaign({});
  }

  /** Deletes one entity file of the open campaign (no error when it is already gone). */
  async removeEntity(folder: EntityFolder | 'pcs' | 'encounters', id: string): Promise<void> {
    const slug = this.requireSlug();
    await this.store.removeFile(this.dir(slug, folder, entityFile(id)));
    await this.touch();
  }

  async writeEntity(folder: EntityFolder, id: string, value: unknown): Promise<void> {
    await this.store.writeJson(this.dir(this.requireSlug(), folder, entityFile(id)), value);
    await this.touch();
  }

  /** Several entity files, touching campaign.json once at the end. */
  async writeEntities(folder: EntityFolder, values: readonly { id: string }[]): Promise<void> {
    const slug = this.requireSlug();
    for (const value of values) {
      await this.store.writeJson(this.dir(slug, folder, entityFile(value.id)), value);
    }
    await this.touch();
  }

  // ---------- PC cards ----------

  async savePc(input: PCCard): Promise<PCCard> {
    const slug = this.requireSlug();
    const pc = PCCard.parse({
      ...input,
      schemaVersion: PC_SCHEMA_VERSION,
      ...stamped(input),
    });
    await this.store.writeJson(this.dir(slug, 'pcs', entityFile(pc.id)), pc);
    await this.touch();
    return pc;
  }

  async removePc(pcId: string): Promise<void> {
    await this.removeEntity('pcs', pcId);
  }

  /**
   * Copies another campaign's PC card into the open one (DESIGN.md §6.3, ADR 0037, "Import from
   * another campaign…"): a new id, full HP, and its portrait file copied across. The original is
   * untouched and the two are independent afterwards.
   */
  async copyPcFrom(campaignId: string, pcId: string): Promise<PCCard> {
    const fromSlug = await this.slugFor(campaignId);
    const source = await this.store.readJson(
      this.dir(fromSlug, 'pcs', entityFile(pcId)),
      PCCard,
      'pc',
    );
    const { currentHp: _hp, tempHp: _temp, portrait, ...rest } = source;
    const copied = portrait ? await this.copyAssetFrom(fromSlug, portrait) : null;
    return this.savePc({ ...rest, id: '', createdAt: '', ...(copied ? { portrait: copied } : {}) });
  }

  /** Reads one entity file from any campaign, open or not. */
  async readEntityFrom<T>(
    campaignId: string,
    folder: EntityFolder,
    id: string,
    schema: ZodType<T>,
    kind: 'npc' | 'pc',
  ): Promise<{ slug: string; value: T }> {
    const slug = await this.slugFor(campaignId);
    const value = await this.store.readJson(this.dir(slug, folder, entityFile(id)), schema, kind);
    return { slug, value };
  }

  /**
   * Sets or clears a PC's or NPC's portrait in any campaign, open or not (creature art, ADR
   * 0033). The old picture file stays: a token placed from the NPC may still show it.
   */
  async setPortrait(
    campaignId: string,
    kind: 'pc' | 'npc',
    id: string,
    portrait: string | null,
  ): Promise<void> {
    const folder = kind === 'pc' ? 'pcs' : 'npcs';
    const schema: ZodType<PCCard | NPC> = kind === 'pc' ? PCCard : NPC;
    const slug = await this.slugFor(campaignId);
    const value = await this.store.readJson(this.dir(slug, folder, entityFile(id)), schema, kind);
    const { portrait: _old, ...rest } = value as { portrait?: string } & Record<string, unknown>;
    await this.store.writeJson(this.dir(slug, folder, entityFile(id)), {
      ...rest,
      ...(portrait ? { portrait } : {}),
      updatedAt: nowIso(),
    });
  }

  /** The folder of a campaign by id, for writing a picture into it. */
  async campaignDir(campaignId: string, ...rest: string[]): Promise<string> {
    return this.dir(await this.slugFor(campaignId), ...rest);
  }

  /**
   * Copies a campaign-relative file (a portrait) from another campaign into the open one under
   * a new name in the same folder. Null when the file is missing, so a copy never points at a
   * picture its campaign does not have.
   */
  async copyAssetFrom(fromSlug: string, relative: string): Promise<string | null> {
    const slash = relative.lastIndexOf('/');
    const folder = slash >= 0 ? relative.slice(0, slash) : 'tokens';
    const dot = relative.lastIndexOf('.');
    const ext = dot > slash ? relative.slice(dot) : '';
    const target = `${folder}/${ulid()}${ext}`;
    const ok = await this.store.copyFile(
      this.dir(fromSlug, relative),
      this.dir(this.requireSlug(), target),
    );
    return ok ? target : null;
  }

  // ---------- encounters ----------

  async saveEncounter(input: Encounter): Promise<Encounter> {
    const slug = this.requireSlug();
    const encounter = Encounter.parse({
      ...input,
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      ...stamped(input),
    });
    await this.store.writeJson(this.dir(slug, 'encounters', entityFile(encounter.id)), encounter);
    await this.touch();
    return encounter;
  }

  async getEncounter(encounterId: string): Promise<Encounter> {
    const slug = this.requireSlug();
    return this.store.readJson(
      this.dir(slug, 'encounters', entityFile(encounterId)),
      Encounter,
      'encounter',
    );
  }

  async removeEncounter(encounterId: string): Promise<void> {
    await this.removeEntity('encounters', encounterId);
  }

  async saveCombatState(encounterId: string, state: CombatState | null): Promise<Encounter> {
    const current = await this.getEncounter(encounterId);
    // A late save of a fight that has since ended would bring it back as in progress.
    if (state && current.results.some((r) => r.endedAt >= state.startedAt)) {
      this.logger.warn(`Ignored a save of encounter ${encounterId}'s fight after it ended`);
      return current;
    }
    return this.saveEncounter({ ...current, state: state ? CombatState.parse(state) : null });
  }

  async finishEncounter(encounterId: string, result: EncounterResult): Promise<Encounter> {
    const current = await this.getEncounter(encounterId);
    if (current.state) await this.carryOver(current.state.combatants);
    return this.saveEncounter({ ...current, state: null, results: [...current.results, result] });
  }

  /**
   * What a fight leaves behind (ADR 0012): PC cards keep their current and temp HP, named NPCs
   * keep HP and whether they are alive, and both keep their conditions without the durations
   * that only count in a fight (ADR 0049). A card or NPC that no longer exists is skipped.
   */
  private async carryOver(combatants: CombatState['combatants']): Promise<void> {
    const slug = this.requireSlug();
    for (const c of combatants) {
      if (c.ref.kind === 'pc') {
        const pc = await this.readOptional(
          this.dir(slug, 'pcs', entityFile(c.ref.pcId)),
          PCCard,
          'pc',
        );
        if (pc) {
          await this.savePc({
            ...pc,
            // A fight's HP is unbounded (Combatant.hp); the card's is not.
            currentHp: Math.max(0, c.hp.current),
            tempHp: c.hp.temp,
            conditions: carriedOut(c.conditions),
          });
        }
      } else if (c.ref.kind === 'npc') {
        const npc = await this.readOptional(
          this.dir(slug, 'npcs', entityFile(c.ref.npcId)),
          NPC,
          'npc',
        );
        if (npc) {
          await this.writeEntity(
            'npcs',
            npc.id,
            NPC.parse({
              ...npc,
              hp: { current: Math.max(0, c.hp.current), max: c.hp.max, temp: c.hp.temp },
              isAlive: !c.dead,
              conditions: carriedOut(c.conditions),
              updatedAt: nowIso(),
            }),
          );
        }
      }
    }
  }

  private async readOptional<T>(
    relative: string,
    schema: ZodType<T>,
    kind: 'pc' | 'npc',
  ): Promise<T | null> {
    try {
      return await this.store.readJson(relative, schema, kind);
    } catch {
      return null;
    }
  }
}
