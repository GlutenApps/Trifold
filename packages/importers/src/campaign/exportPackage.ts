import type {
  Adventure,
  Campaign,
  CampaignCounter,
  CampaignExportOptions,
  CampaignTimer,
  Encounter,
  Note,
  NPC,
  PCCard,
  PinnedRoll,
  Session,
  RecordRef,
  Scene,
} from '@trifold/schema';
import { CAMPAIGN_ENTITIES, type CampaignEntityFolder } from '@trifold/schema';
import { HOMEBREW_SOURCE_ID, isBundledSource, isCampaignSource } from '@trifold/rules';

/**
 * Campaign export and import as pure data (ADR 0015). The main process reads the campaign folder
 * into `CampaignParts`, runs these, and zips or writes the result; nothing here touches disk.
 */
export interface CampaignParts {
  campaign: Campaign;
  pcs: PCCard[];
  encounters: Encounter[];
  adventures: Adventure[];
  notes: Note[];
  npcs: NPC[];
  scenes: Scene[];
  counters: CampaignCounter[];
  /** Definitions only: nothing about a run is stored, so a fresh start leaves them as they are. */
  timers: CampaignTimer[];
  /** Results of play: a fresh start leaves them out. */
  pinnedRolls: PinnedRoll[];
  /** The session log (ADR 0040), also a result of play: a fresh start leaves it out. */
  sessions: Session[];
}

/** Its array keys: each must be a folder of `CAMPAIGN_ENTITIES`, and each folder one of them. */
type PartsArrayKey = {
  [K in keyof CampaignParts]: CampaignParts[K] extends readonly unknown[] ? K : never;
}[keyof CampaignParts];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type AssertTrue<T extends true> = T;
type _EntitiesCoverParts = AssertTrue<Same<PartsArrayKey, CampaignEntityFolder>>;

/**
 * Resets what play changed and keeps what the DM wrote or built: PC and NPC HP, the dead, fights
 * in progress (with their conditions), results and logs, the active adventure, and dead marks
 * on tokens, counter values (back to each counter's initial value) and pinned rolls. Token
 * positions stay.
 */
export function freshStart(parts: CampaignParts): CampaignParts {
  return {
    ...parts,
    campaign: { ...parts.campaign, activeAdventureId: null },
    pcs: parts.pcs.map((pc) => {
      const { currentHp: _hp, tempHp: _temp, ...rest } = pc;
      return rest;
    }),
    npcs: parts.npcs.map((npc) => {
      const { hp: _hp, ...rest } = npc;
      return { ...rest, isAlive: true };
    }),
    encounters: parts.encounters.map((e) => ({ ...e, state: null, results: [] })),
    scenes: parts.scenes.map((s) => ({
      ...s,
      tokens: s.tokens.map((t) => ({ ...t, dead: false })),
    })),
    counters: parts.counters.map((c) => ({ ...c, value: c.initial })),
    pinnedRolls: [],
    sessions: [],
  };
}

/**
 * The campaign with its party left out: the PC cards, and everything that only makes sense with
 * them, so nothing in the file points at a character that is not there. That is each PC's
 * tokens on the maps, the creatures a PC summoned, PCs listed in an encounter, and the link from
 * an NPC companion to its PC (the NPC stays). A fight in progress that a PC is in cannot go on
 * without them, so it is put away; the encounter stays.
 */
export function withoutParty(parts: CampaignParts): CampaignParts {
  return {
    ...parts,
    pcs: [],
    npcs: parts.npcs.map((npc) => {
      const { companionOf: _pc, ...rest } = npc;
      return rest;
    }),
    encounters: parts.encounters.map((e) => ({
      ...e,
      combatants: e.combatants.filter((c) => c.ref.kind !== 'pc'),
      state: e.state?.combatants.some((c) => c.ref.kind === 'pc') ? null : e.state,
    })),
    scenes: parts.scenes.map((s) => ({
      ...s,
      tokens: s.tokens.filter((t) => t.ref.kind !== 'pc' && t.summon?.ownerKind !== 'pc'),
    })),
  };
}

/**
 * What goes into the file: fresh start when asked, the party only when asked, and never the
 * scene music, which points at this Library's music.
 */
export function prepareExport(parts: CampaignParts, options: CampaignExportOptions): CampaignParts {
  const kept = options.state === 'fresh' ? freshStart(parts) : parts;
  const base = options.party ? kept : withoutParty(kept);
  return {
    ...base,
    scenes: base.scenes.map((s) => {
      const { audio: _audio, ...rest } = s;
      return rest;
    }),
  };
}

/**
 * Every compendium record the campaign points at, wherever it sits (NPC stat blocks, encounter
 * templates, combatants in a saved fight, tokens), found by shape so a new place is never missed.
 */
export function recordRefsIn(value: unknown): RecordRef[] {
  const found = new Map<string, RecordRef>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (
      typeof o['recordId'] === 'string' &&
      typeof o['sourceId'] === 'string' &&
      typeof o['key'] === 'string'
    ) {
      const ref = o as unknown as RecordRef;
      found.set(`${ref.sourceId}\u0000${ref.recordId}`, ref);
    }
    for (const child of Object.values(o)) walk(child);
  };
  walk(value);
  return [...found.values()];
}

/** The records an export cannot carry: from sources the DM imported (never bundled, ADR 0015). */
export function importedSourceRefs(parts: CampaignParts): RecordRef[] {
  return recordRefsIn(parts).filter(
    // A campaign's own creatures (ADR 0035) travel inside the campaign, not as a source.
    (r) =>
      r.sourceId !== HOMEBREW_SOURCE_ID &&
      !isBundledSource(r.sourceId) &&
      !isCampaignSource(r.sourceId),
  );
}

export function homebrewIdsIn(parts: CampaignParts): string[] {
  return recordRefsIn(parts)
    .filter((r) => r.sourceId === HOMEBREW_SOURCE_ID)
    .map((r) => r.recordId);
}

/**
 * Campaign-relative files only the left-out PCs used (portraits), so a party-off export does not
 * carry the players' pictures. A file anything kept still names is kept.
 */
export function filesOnlyLeftOutPcsUse(all: CampaignParts, kept: CampaignParts): string[] {
  const keptText = JSON.stringify(kept);
  return all.pcs
    .filter((pc) => !kept.pcs.some((k) => k.id === pc.id))
    .map((pc) => pc.portrait)
    .filter((p): p is string => !!p && !keptText.includes(JSON.stringify(p)));
}

/**
 * For Import as a copy: a new id for the campaign and every object in it, replaced wherever the
 * old one appears (links, tokens, fights, adventures), so the copy never points at the original.
 * `newId` is told the old id, so the new ones can follow from it (the sample campaign's, ADR 0016).
 */
export function withNewIds(parts: CampaignParts, newId: (old: string) => string): CampaignParts {
  const ids = new Map<string, string>();
  const claim = (id: string) => {
    if (!ids.has(id)) ids.set(id, newId(id));
  };
  claim(parts.campaign.id);
  for (const { folder } of CAMPAIGN_ENTITIES) {
    for (const item of parts[folder]) claim(item.id);
  }
  const swap = (v: unknown): unknown => {
    if (typeof v === 'string') return ids.get(v) ?? v;
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, swap(child)]));
    }
    return v;
  };
  return swap(parts) as CampaignParts;
}
