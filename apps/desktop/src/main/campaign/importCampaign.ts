import { markLibraryChoices } from '../index/sync';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { ulid } from 'ulid';
import type { CampaignImportReport } from '@trifold/api';
import {
  IMPORTER_VERSION,
  parseCampaignXml,
  type ImportedCombatant,
  type ImportedEncounter,
  type ImportedPc,
} from '@trifold/importers';
import { CAMPAIGN_FILE_SUFFIX, normalizeKey, refOf } from '@trifold/rules';
import {
  CAMPAIGN_SCHEMA_VERSION,
  PC_SCHEMA_VERSION,
  errorMessage,
  nowIso,
  type CombatantTemplate,
  type Encounter,
  type MonsterRecord,
  type Note,
  type NPC,
  type PCCard,
  type Source,
} from '@trifold/schema';
import type { IndexDb } from '../index/IndexDb';
import type { LibraryStore } from '../library/LibraryStore';
import type { Logger } from '../log';
import { countsOf } from '../sources/deleteBooks';
import type { SourceRepository } from '../sources/repository';
import { CampaignEntities } from './entities';
import type { CampaignRepository } from './repository';

/**
 * Importing a Lion's Den campaign XML (DATA-FORMATS.md §3) into the Library. The parser in
 * `@trifold/importers` turns the file into plain lists; this module writes them as PC cards,
 * NPCs, notes, adventures and encounters, matches combatants to records by key, and files
 * inline stat blocks as a source of their own. `importCampaignXml` below.
 */
export interface CampaignImportContext {
  store: LibraryStore;
  sources: SourceRepository;
  index: IndexDb;
  campaigns: CampaignRepository;
  logger: Logger;
}

function pcFromImport(q: ImportedPc, existing?: PCCard): PCCard {
  const now = nowIso();
  return {
    schemaVersion: PC_SCHEMA_VERSION,
    id: existing?.id ?? ulid(),
    name: q.name,
    playerName: q.playerName ?? existing?.playerName ?? '',
    classText: q.classText ?? existing?.classText ?? '',
    level: q.level ?? existing?.level ?? 1,
    maxHp: q.maxHp ?? existing?.maxHp ?? 10,
    ac: q.ac ?? existing?.ac ?? 10,
    initiativeBonus: q.initiativeBonus ?? existing?.initiativeBonus ?? 0,
    speed: q.speed ?? existing?.speed ?? 30,
    passives: {
      perception: q.passivePerception ?? existing?.passives.perception ?? 10,
      insight: existing?.passives.insight ?? 10,
      investigation: existing?.passives.investigation ?? 10,
    },
    ...(q.spellSaveDc !== undefined
      ? { spellSaveDc: q.spellSaveDc }
      : existing?.spellSaveDc !== undefined
        ? { spellSaveDc: existing.spellSaveDc }
        : {}),
    saves: Object.keys(q.saves).length ? q.saves : (existing?.saves ?? {}),
    notes: q.notes || existing?.notes || '',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

function recordTemplate(
  record: MonsterRecord,
  c: Pick<ImportedCombatant, 'quantity' | 'role' | 'hidden' | 'label' | 'maxHp'>,
): CombatantTemplate {
  return {
    id: ulid(),
    ref: {
      kind: 'record',
      ref: refOf(record),
      name: record.displayName,
    },
    quantity: c.quantity,
    role: c.role,
    hidden: c.hidden,
    ...(c.label ? { label: c.label } : {}),
    ...(c.maxHp !== undefined && c.maxHp !== (record.data.hp?.average ?? c.maxHp)
      ? { hpOverride: c.maxHp }
      : {}),
    cache: {
      xp: record.data.xp,
      cr: record.data.cr,
      type: record.data.type,
      hp: record.data.hp?.average ?? 0,
      ac: record.data.ac?.value ?? 10,
    },
  };
}

/**
 * Imports a Game Master campaign XML (or a Fight Club GM export) into a new campaign, or merges
 * its PCs, NPCs, notes and encounters into the open one. Inline stat blocks become a source of
 * their own so encounters and NPCs can reference them like any other record.
 */
export async function importCampaignXml(
  ctx: CampaignImportContext,
  filePath: string,
  mode: 'new' | 'merge',
): Promise<CampaignImportReport> {
  const before = ctx.campaigns.currentId;
  const made: Made = {};
  try {
    return await importInto(ctx, filePath, mode, made);
  } catch (err) {
    if (made.campaignId) await undoNew(ctx, made.campaignId, made.sourceId, before);
    throw err;
  }
}

/** What an import as new has made so far: what a failed one takes away again. */
interface Made {
  campaignId?: string;
  sourceId?: string;
}

/**
 * A failed import as new leaves nothing behind: the half-made campaign and its stat-block source
 * go, and the campaign open before is opened again, so main and the console, which never left
 * it, agree. Each step is tried on its own and logged; the import's own error is what is shown.
 */
async function undoNew(
  ctx: CampaignImportContext,
  campaignId: string,
  sourceId: string | undefined,
  before: string | null,
): Promise<void> {
  const step = async (what: string, run: () => unknown): Promise<void> => {
    try {
      await run();
    } catch (err) {
      ctx.logger.warn(`campaign import: could not ${what}: ${errorMessage(err)}`);
    }
  };
  if (sourceId) {
    await step('unindex its stat blocks', () => ctx.index.removeSource(sourceId));
    await step('remove its stat blocks', () => ctx.sources.remove(sourceId));
  }
  await step('remove the half-made campaign', () => ctx.campaigns.remove(campaignId));
  if (before) await step('reopen the campaign open before', () => ctx.campaigns.open(before));
  ctx.logger.info(`campaign import failed; the half-made campaign ${campaignId} was removed`);
}

async function importInto(
  ctx: CampaignImportContext,
  filePath: string,
  mode: 'new' | 'merge',
  made: Made,
): Promise<CampaignImportReport> {
  const xml = await readFile(filePath, 'utf8');
  const fileName = basename(filePath, extname(filePath));
  const statBlockSourceId = ulid();
  const parsed = parseCampaignXml(xml, {
    statBlockSourceId,
    defaultEdition: '2014',
    edition2024Books: ctx.store.getSettings().edition2024Books,
  });
  const root = (parsed.rootElement ?? '').toLowerCase();
  if (parsed.rootElement && root !== 'campaign' && root !== 'data') {
    throw new Error(`This file is not a campaign XML (root element <${parsed.rootElement}>).`);
  }
  const warnings = [...parsed.warnings];
  const name = parsed.name ?? fileName;

  if (mode === 'new') made.campaignId = (await ctx.campaigns.create(name)).campaign.id;
  else if (!ctx.campaigns.current) {
    throw new Error('Open a campaign first, or import as a new campaign');
  }
  const bundle = await ctx.campaigns.bundle();
  const entities = new CampaignEntities(ctx.campaigns);

  // Inline stat blocks and nested spells → their own source, indexed immediately.
  if (parsed.statBlocks.length > 0) {
    const counts = countsOf(parsed.statBlocks);
    const source: Source = {
      schemaVersion: 1,
      id: statBlockSourceId,
      name: `${name}${CAMPAIGN_FILE_SUFFIX}`,
      kind: 'xml',
      enabled: true,
      // An adventure's own stat blocks stay in its campaign (ADR 0036); the DM can widen it.
      campaignIds: [bundle.campaign.id],
      defaultEdition: '2014',
      edition2024Books: [],
      license: { nonSrd: true, attribution: null },
      importedAt: nowIso(),
      importerVersion: IMPORTER_VERSION,
      recordCounts: counts,
      warnings: [],
    };
    if (mode === 'new') made.sourceId = statBlockSourceId;
    await ctx.sources.writeRecords(statBlockSourceId, parsed.statBlocks);
    await ctx.sources.write(source);
    ctx.index.replaceSource(source, parsed.statBlocks);
    markLibraryChoices(ctx.index, ctx.store);
  }

  /**
   * One record saved, or a warning naming it (ground rule 5): a value the file holds that a
   * schema refuses costs that record, not the rest of the import.
   */
  const kept = async <T>(what: string, save: () => Promise<T>): Promise<T | null> => {
    try {
      return await save();
    } catch (err) {
      warnings.push(`${what} was not imported: ${errorMessage(err)}`);
      ctx.logger.warn(`campaign import: ${what} was not imported (${errorMessage(err)})`);
      return null;
    }
  };

  const findRecord = async (nameOrKey: string): Promise<MonsterRecord | null> => {
    // Only stat blocks this campaign can see (ADR 0036), its own file's first.
    const matches = ctx.index.findByKey(
      'monster',
      normalizeKey(nameOrKey),
      false,
      bundle.campaign.id,
    );
    const preferred = bundle.campaign.preferredEdition;
    const pick =
      matches.find((m) => m.sourceId === statBlockSourceId) ??
      matches.find((m) => m.edition === preferred) ??
      matches[0];
    return pick && pick.kind === 'monster' ? pick : null;
  };

  // PCs: merge by name; remember uids for encounter references.
  const pcsByKey = new Map(bundle.pcs.map((p) => [normalizeKey(p.name), p]));
  const pcsByUid = new Map<string, PCCard>();
  let pcCount = 0;
  for (const q of parsed.pcs) {
    const saved = await kept(`PC "${q.name}"`, () =>
      ctx.campaigns.savePc(pcFromImport(q, pcsByKey.get(normalizeKey(q.name)))),
    );
    if (!saved) continue;
    pcCount += 1;
    pcsByKey.set(normalizeKey(saved.name), saved);
    if (q.uid) pcsByUid.set(q.uid, saved);
  }

  // NPCs, with stat block links.
  const npcsByKey = new Map(bundle.npcs.map((n) => [normalizeKey(n.name), n]));
  const npcsByUid = new Map<string, { npc: NPC; isEnemy: boolean }>();
  let npcCount = 0;
  for (const n of parsed.npcs) {
    const record = n.statBlockKey ? await findRecord(n.statBlockKey) : await findRecord(n.name);
    const saved = await kept(`NPC "${n.name}"`, () =>
      entities.saveNpc({
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        id: '',
        name: n.name,
        role: n.role,
        location: n.location,
        notes: n.notes,
        isAlive: n.isAlive,
        ...(record
          ? {
              recordRef: refOf(record),
            }
          : {}),
        createdAt: '',
        updatedAt: '',
      }),
    );
    if (!saved) continue;
    npcCount += 1;
    npcsByKey.set(normalizeKey(saved.name), saved);
    if (n.uid) npcsByUid.set(n.uid, { npc: saved, isEnemy: n.isEnemy });
  }

  const unresolved: string[] = [];
  const templateFor = async (c: ImportedCombatant): Promise<CombatantTemplate> => {
    const base = {
      quantity: c.quantity,
      role: c.role,
      hidden: c.hidden,
      label: c.label,
      maxHp: c.maxHp,
    };
    // Game Master uid references to PCs and NPCs.
    if (c.uid) {
      const pc = pcsByUid.get(c.uid);
      if (pc) {
        return {
          id: ulid(),
          ref: { kind: 'pc', pcId: pc.id, name: pc.name },
          quantity: 1,
          role: 'ally',
          hidden: c.hidden,
        };
      }
      const hit = npcsByUid.get(c.uid);
      if (hit) {
        const role = hit.isEnemy ? 'enemy' : 'ally';
        if (hit.npc.recordRef) {
          const record = await findRecord(hit.npc.recordRef.key);
          if (record) {
            const label = hit.npc.name !== record.displayName ? hit.npc.name : c.label;
            return recordTemplate(record, { ...base, role, ...(label ? { label } : {}) });
          }
        }
        return {
          id: ulid(),
          ref: { kind: 'npc', npcId: hit.npc.id, name: hit.npc.name },
          quantity: 1,
          role,
          hidden: c.hidden,
        };
      }
      unresolved.push(c.name);
    }
    // Named entries: PC card, NPC, then any monster record.
    const pc = pcsByKey.get(normalizeKey(c.name));
    if (c.isPc || pc) {
      if (pc) {
        return {
          id: ulid(),
          ref: { kind: 'pc', pcId: pc.id, name: pc.name },
          quantity: 1,
          role: 'ally',
          hidden: c.hidden,
          ...(c.label ? { label: c.label } : {}),
        };
      }
      unresolved.push(c.name);
    }
    const npc = npcsByKey.get(normalizeKey(c.name));
    if (npc && !npc.recordRef) {
      return {
        id: ulid(),
        ref: { kind: 'npc', npcId: npc.id, name: npc.name },
        quantity: 1,
        role: c.role,
        hidden: c.hidden,
        ...(c.label ? { label: c.label } : {}),
        ...(c.maxHp !== undefined ? { hpOverride: c.maxHp } : {}),
      };
    }
    const record = await findRecord(c.statBlockKey ?? npc?.recordRef?.key ?? c.name);
    if (record) return recordTemplate(record, base);
    if (!c.isPc && !c.uid) unresolved.push(c.name);
    return {
      id: ulid(),
      ref: { kind: 'custom', name: c.name },
      quantity: c.quantity,
      role: c.role,
      hidden: c.hidden,
      ...(c.label ? { label: c.label } : {}),
      ...(c.maxHp !== undefined ? { hpOverride: c.maxHp } : {}),
      cache: { xp: 0, cr: '', type: '', hp: c.maxHp ?? c.hp ?? 0, ac: 10 },
    };
  };

  const saveEncounter = (e: ImportedEncounter): Promise<Encounter | null> =>
    kept(`Encounter "${e.name}"`, async () => {
      const combatants: CombatantTemplate[] = [];
      for (const c of e.combatants) combatants.push(await templateFor(c));
      return ctx.campaigns.saveEncounter({
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        id: '',
        name: e.name,
        combatants,
        notes: e.notes,
        state: null,
        results: [],
        createdAt: '',
        updatedAt: '',
      });
    });

  const saveNote = (
    title: string,
    body: string,
    parentId: string | null = null,
    kind: Note['kind'] = 'note',
  ) =>
    kept(`${kind === 'folder' ? 'Folder' : 'Note'} "${title}"`, () =>
      entities.saveNote({
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        id: '',
        kind,
        title,
        body,
        tags: [],
        links: [],
        parentId,
        order: 0,
        createdAt: '',
        updatedAt: '',
      }),
    );

  let noteCount = 0;
  let encounterCount = 0;
  let adventureCount = 0;
  for (const n of parsed.notes) {
    if (await saveNote(n.title, n.body)) noteCount += 1;
  }
  for (const e of parsed.encounters) {
    if (await saveEncounter(e)) encounterCount += 1;
  }
  let order = bundle.adventures.length;
  for (const a of parsed.adventures) {
    // An adventure's notes land in a folder named after it (ADR 0010); the adventure record is
    // still written so its encounter and note links survive.
    const folder = a.notes.length ? await saveNote(a.name, '', null, 'folder') : null;
    const noteIds: string[] = [];
    for (const n of a.notes) {
      const note = await saveNote(n.title, n.body, folder?.id ?? null);
      if (!note) continue;
      noteIds.push(note.id);
      noteCount += 1;
    }
    const encounterIds: string[] = [];
    for (const e of a.encounters) {
      const encounter = await saveEncounter(e);
      if (!encounter) continue;
      encounterIds.push(encounter.id);
      encounterCount += 1;
    }
    const adventure = await kept(`Adventure "${a.name}"`, () =>
      entities.saveAdventure({
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        id: '',
        name: a.name,
        summary: a.summary,
        sceneIds: [],
        encounterIds,
        noteIds,
        order,
        createdAt: '',
        updatedAt: '',
      }),
    );
    if (!adventure) continue;
    order += 1;
    adventureCount += 1;
  }
  if (parsed.items.length > 0) {
    const items = await saveNote(
      'Items from import',
      parsed.items
        .map(
          (i) =>
            `- ${i.quantity > 1 ? `${i.quantity} × ` : ''}${i.name}${i.text ? `\n  ${i.text.replace(/\n/g, '\n  ')}` : ''}`,
        )
        .join('\n'),
    );
    if (items) noteCount += 1;
  }

  const unique = [...new Set(unresolved)];
  if (unique.length > 0) {
    warnings.push(`Combatants without a matching record or PC card: ${unique.join(', ')}`);
  }
  ctx.logger.info(
    `campaign "${name}" ${mode === 'new' ? 'imported' : 'merged'}: ${pcCount} PCs, ${npcCount} NPCs, ${noteCount} notes, ${adventureCount} adventures, ${encounterCount} encounters, ${parsed.statBlocks.length} inline records`,
  );
  return {
    campaignId: bundle.campaign.id,
    name,
    mode,
    counts: {
      pcs: pcCount,
      npcs: npcCount,
      notes: noteCount,
      adventures: adventureCount,
      encounters: encounterCount,
      statBlocks: parsed.statBlocks.length,
    },
    unresolved: unique,
    warnings,
  };
}
