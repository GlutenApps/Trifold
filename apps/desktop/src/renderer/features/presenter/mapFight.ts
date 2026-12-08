import { ulid } from 'ulid';
import {
  creatureTypeText,
  numberedNames,
  footprintForSize,
  encounterFormation,
  type Point,
} from '@trifold/rules';
import {
  CAMPAIGN_SCHEMA_VERSION,
  nowIso,
  type CombatantTemplate,
  type Encounter,
  type PCCard,
  type Scene,
  type Token,
} from '@trifold/schema';
import { creatureGroupNames, isHorde, withParty } from '../encounters/build';
import { maskedLabelFor, newToken } from './tokenBuild';
import type { ScenePatch } from './sceneUpdate';

/**
 * A map's fight (ADR 0005, ADR 0012, ADR 0044): starting combat from the tokens on a map, and
 * dropping a built encounter's creatures onto one. Plain functions, handed what they need by
 * MapEditor, which keeps only the buttons.
 */

/** What the map's fight functions save, start and change. */
export interface MapFightDeps {
  pcs: PCCard[];
  saveEncounter(encounter: Encounter): Promise<Encounter | null>;
  begin(encounter: Encounter, pcs: PCCard[]): Promise<void>;
  resume(encounter: Encounter): Promise<void>;
  /** Opens the tracker, away from the map. */
  openEncounters(): void;
  patch(p: ScenePatch): void;
}

/** A combat template for a creature token on this map, with its record's cached values. */
export async function templateFromToken(token: Token): Promise<CombatantTemplate> {
  let cache: CombatantTemplate['cache'];
  if (token.ref.kind === 'record') {
    const record = await window.trifold.compendium.get(token.ref.ref.recordId);
    if (record?.kind === 'monster') {
      cache = {
        xp: record.data.xp,
        cr: record.data.cr,
        type: record.data.type,
        hp: record.data.hp?.average ?? 0,
        ac: record.data.ac?.value ?? 10,
      };
    }
  }
  return {
    id: ulid(),
    ref: token.ref,
    label: token.label,
    quantity: 1,
    role: token.role,
    hidden: token.hidden,
    tokenId: token.id,
    ...(cache ? { cache } : {}),
  };
}

/** The party members on this map and their tokens: who is here for a fight (ADR 0044). */
export const partyOnMap = (tokens: readonly Token[]) =>
  new Map(
    tokens.flatMap((t) =>
      t.kind === 'pc' && t.ref.kind === 'pc' ? [[t.ref.pcId, t.id] as const] : [],
    ),
  );

/**
 * Start combat: the linked encounter (going to it, resuming it, or beginning it with the loose
 * creatures and the party on the map), or else a new encounter built from the creature tokens.
 */
export async function startCombatFromMap(
  scene: Scene,
  linkedEncounter: Encounter | null,
  combatEncounterId: string | null,
  deps: MapFightDeps,
): Promise<void> {
  const pcs = deps.pcs;
  if (linkedEncounter) {
    if (combatEncounterId === linkedEncounter.id) {
      deps.openEncounters();
      return;
    }
    if (linkedEncounter.state) {
      await deps.resume(linkedEncounter);
      deps.openEncounters();
      return;
    }
    // Creatures dropped on the map besides the linked ones join the fight, and so does the
    // party on the map (ADR 0044).
    const linked = new Set(
      linkedEncounter.combatants.flatMap((t) => t.tokenIds ?? (t.tokenId ? [t.tokenId] : [])),
    );
    const loose = scene.tokens.filter((t) => t.kind === 'creature' && !linked.has(t.id));
    const withLoose = {
      ...linkedEncounter,
      combatants: [
        ...linkedEncounter.combatants,
        ...(await Promise.all(loose.map(templateFromToken))),
      ],
    };
    const fight = withParty(withLoose, pcs, partyOnMap(scene.tokens));
    const saved = await deps.saveEncounter({ ...fight, updatedAt: nowIso() });
    if (!saved) return;
    await deps.begin(saved, pcs);
    deps.openEncounters();
    return;
  }
  const creatures = scene.tokens.filter((t) => t.kind === 'creature');
  const templates: CombatantTemplate[] = await Promise.all(creatures.map(templateFromToken));
  const encounter: Encounter = withParty(
    {
      schemaVersion: CAMPAIGN_SCHEMA_VERSION,
      id: ulid(),
      name: scene.title,
      sceneId: scene.id,
      combatants: templates,
      notes: '',
      state: null,
      results: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
    pcs,
    partyOnMap(scene.tokens),
  );
  const saved = await deps.saveEncounter(encounter);
  if (!saved) return;
  deps.patch({ encounterId: saved.id });
  await deps.begin(saved, pcs);
  deps.openEncounters();
}

/**
 * Drops a built encounter's creatures on the map, hidden from the players, around `centre` (a
 * grid cell), and links the encounter to the scene so Start combat runs it (ADR 0005).
 * Creatures already placed here keep their tokens; PCs use the party's own tokens.
 */
export async function placeEncounterOnMap(
  scene: Scene,
  encounter: Encounter,
  centre: Point,
  glyphFor: (
    creature: { name: string; type?: string | null },
    kind: 'creature' | 'marker',
  ) => string | null,
  deps: Pick<MapFightDeps, 'saveEncounter' | 'patch'>,
): Promise<void> {
  const onMap = new Set(scene.tokens.map((t) => t.id));
  const added: Token[] = [];
  const combatants: CombatantTemplate[] = [];
  const creatureNames = creatureGroupNames(encounter.combatants);
  for (const template of encounter.combatants) {
    if (template.ref.kind === 'pc') {
      combatants.push(template);
      continue;
    }
    let size: string | null | undefined;
    let type = template.cache?.type;
    // The whole type, tag and all, picks the glyph (`humanoid (goblinoid)`).
    let glyphType = type;
    if (template.ref.kind === 'record') {
      const record = await window.trifold.compendium.get(template.ref.ref.recordId);
      if (record?.kind === 'monster') {
        size = record.data.size;
        type = record.data.type || type;
        glyphType = creatureTypeText(type, record.data.subtype);
      }
    }
    const glyph = glyphFor(
      { name: template.ref.name, ...(glyphType ? { type: glyphType } : {}) },
      'creature',
    );
    const had = template.tokenIds ?? (template.tokenId ? [template.tokenId] : []);
    const horde = isHorde(template);
    const names =
      creatureNames.get(template.id) ??
      numberedNames(template.label || template.ref.name, template.quantity);
    const tokenIds = names.map((label, i) => {
      const kept = had[i];
      if (kept && onMap.has(kept)) return kept;
      const token = newToken({
        kind: 'creature',
        ref: template.ref,
        label,
        // A horde is one token, at least two squares across, named as a horde (ADR 0047).
        maskedLabel: `${maskedLabelFor(type)}${horde ? ' horde' : ''}`,
        at: { x: 0, y: 0 },
        footprint: horde && footprintForSize(size) < 2 ? 2 : footprintForSize(size),
        role: template.role,
        hidden: true,
        nameMasked: true,
        glyph,
      });
      added.push(token);
      return token.id;
    });
    const { tokenId: _single, ...rest } = template;
    combatants.push({ ...rest, tokenIds });
  }
  const spots = encounterFormation(
    added.map((t) => t.footprint),
    centre,
  );
  const placed = added.map((t, i) => ({ ...t, ...spots[i] }));
  const saved = await deps.saveEncounter({
    ...encounter,
    sceneId: scene.id,
    combatants,
    updatedAt: nowIso(),
  });
  if (!saved) return;
  // Onto the tokens as they are now: some may have been added or moved during the waits.
  deps.patch((latest) => ({ tokens: [...latest.tokens, ...placed], encounterId: saved.id }));
}
