import type {
  Combatant,
  CombatantTemplate,
  CombatState,
  Encounter,
  EntityRef,
  Scene,
  Token,
} from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { flushPendingSaves } from '../../stores/pendingSaves';
import { plural } from '../../format';
import { editEncounterRows } from './builderDraft';
import {
  refersTo,
  replaceInCombatants,
  replaceInTemplates,
  replaceInTokens,
  templateTokenIds,
  type RecordIdentity,
  type RecordTarget,
} from './templates';

/**
 * Replace references (DESIGN.md §6.2, Beta 4): a homebrew copy takes its original's place across
 * the open campaign, or the original comes back. Encounter rows (every copy in them), running and
 * paused fights of those encounters (HP, conditions and turn order kept) and map tokens switch;
 * a row's label and HP override stay, they are the DM's per-encounter choices. Campaign NPCs keep
 * their stat block. The same call in reverse puts the original back.
 */

/** What a replace would change, counted for the confirm, and the edited copies to write. */
export interface ReplacePlan {
  /** Every encounter the replace edits: a row or a fighter in its fight uses the record. */
  encounters: Encounter[];
  /** Encounters with a row that uses it, and how many rows. */
  rowEncounters: number;
  rows: number;
  /** Running or paused fights with a fighter that uses it. */
  fights: number;
  scenes: Scene[];
  tokens: number;
}

/**
 * The replace, worked out without writing anything. `live` is the fight loaded in the tracker,
 * which is fresher than its encounter's saved state.
 */
export function planReplace(
  bundle: { encounters: readonly Encounter[]; scenes: readonly Scene[] },
  from: RecordIdentity,
  to: RecordTarget,
  live?: { encounterId: string; combatants: readonly Combatant[] } | null,
): ReplacePlan {
  return planUses(
    bundle,
    (ref) => refersTo(ref, from),
    {
      rows: (templates) => replaceInTemplates(templates, from, to),
      fight: (state) => ({ ...state, combatants: replaceInCombatants(state.combatants, from, to) }),
      tokens: (tokens) => replaceInTokens(tokens, from, to),
    },
    live,
  );
}

/** What a plan does to each thing that uses the record: an encounter's rows, its fight, a map's tokens. */
export interface UseEdits {
  rows(templates: CombatantTemplate[]): CombatantTemplate[];
  fight(state: CombatState): CombatState;
  tokens(tokens: Token[]): Token[];
}

/**
 * Counts what `test` matches in the encounters, fights and maps, and edits the ones that use it.
 * Replace references and deleting an NPC both plan through this.
 */
export function planUses(
  bundle: { encounters: readonly Encounter[]; scenes: readonly Scene[] },
  test: (ref: EntityRef) => boolean,
  edit: UseEdits,
  live?: { encounterId: string; combatants: readonly Combatant[] } | null,
): ReplacePlan {
  const encounters: Encounter[] = [];
  let rows = 0;
  let rowEncounters = 0;
  let fights = 0;
  for (const e of bundle.encounters) {
    const used = e.combatants.filter((t) => test(t.ref)).length;
    const fighters = live?.encounterId === e.id ? live.combatants : (e.state?.combatants ?? []);
    const inFight = fighters.some((c) => test(c.ref));
    if (!used && !inFight) continue;
    rows += used;
    if (used) rowEncounters += 1;
    if (inFight) fights += 1;
    encounters.push({
      ...e,
      combatants: edit.rows(e.combatants),
      ...(e.state ? { state: edit.fight(e.state) } : {}),
    });
  }
  const scenes: Scene[] = [];
  let tokens = 0;
  for (const s of bundle.scenes) {
    const used = s.tokens.filter((t) => t.kind !== 'marker' && test(t.ref)).length;
    if (!used) continue;
    tokens += used;
    scenes.push({ ...s, tokens: edit.tokens(s.tokens) });
  }
  return { encounters, rowEncounters, rows, fights, scenes, tokens };
}

/** "3 encounters (5 rows), 1 fight and 4 tokens", or '' when nothing uses the record. */
export function describePlan(plan: ReplacePlan): string {
  const parts: string[] = [];
  if (plan.rowEncounters) {
    parts.push(
      `${plural(plan.rowEncounters, 'encounter')}${
        plan.rows > plan.rowEncounters ? ` (${plural(plan.rows, 'row')})` : ''
      }`,
    );
  }
  if (plan.fights) parts.push(plural(plan.fights, 'fight'));
  if (plan.tokens) parts.push(plural(plan.tokens, 'token'));
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The plan against the open campaign, with the tracker's fight as it is now. */
export function planInCampaign(from: RecordIdentity, to: RecordTarget): ReplacePlan | null {
  const current = useCampaignStore.getState().current;
  if (!current) return null;
  const { encounterId, state } = useCombatStore.getState();
  return planReplace(
    current,
    from,
    to,
    encounterId && state ? { encounterId, combatants: state.combatants } : null,
  );
}

/**
 * Carries out the replace in the open campaign: the tracker's fight through the combat store,
 * the builder's open encounter through its own copy, every other encounter and scene saved.
 * Resolves to what changed.
 */
export async function replaceInCampaign(
  from: RecordIdentity,
  to: RecordTarget,
): Promise<ReplacePlan | null> {
  // Edits waiting on a timer land first, so the replace builds on them.
  await flushPendingSaves();
  const plan = planInCampaign(from, to);
  if (!plan) return null;
  const combat = useCombatStore.getState();
  const campaign = useCampaignStore.getState();
  for (const encounter of plan.encounters) {
    await editEncounterRows(encounter.id, combat, {
      fight: () => combat.replaceRecord(from, to),
      rows: (templates) => replaceInTemplates(templates, from, to),
      saved: () => campaign.saveEncounter(encounter),
    });
  }
  for (const scene of plan.scenes) await useCampaignStore.getState().saveScene(scene);
  return plan;
}

/**
 * Replace references within one encounter (ADR 0035, "Every Goblin in this fight"): its rows,
 * its fight, and the map tokens those rows placed. Other encounters and maps are left alone.
 */
export async function replaceInEncounter(
  encounterId: string,
  from: RecordIdentity,
  to: RecordTarget,
): Promise<void> {
  await flushPendingSaves();
  const campaign = useCampaignStore.getState();
  const encounter = campaign.current?.encounters.find((e) => e.id === encounterId);
  if (!encounter) return;
  const tokenIds = new Set(
    encounter.combatants.filter((t) => refersTo(t.ref, from)).flatMap(templateTokenIds),
  );
  const combat = useCombatStore.getState();
  await editEncounterRows(encounterId, combat, {
    fight: () => combat.replaceRecord(from, to),
    rows: (templates) => replaceInTemplates(templates, from, to),
    saved: async () => {
      const plan = planReplace({ encounters: [encounter], scenes: [] }, from, to);
      for (const e of plan.encounters) await campaign.saveEncounter(e);
    },
  });
  if (tokenIds.size === 0) return;
  for (const scene of useCampaignStore.getState().current?.scenes ?? []) {
    if (!scene.tokens.some((t) => tokenIds.has(t.id) && refersTo(t.ref, from))) continue;
    await useCampaignStore.getState().saveScene({
      ...scene,
      tokens: scene.tokens.map((t) =>
        tokenIds.has(t.id) && refersTo(t.ref, from) ? { ...t, ref: to.ref } : t,
      ),
    });
  }
}

/**
 * What a campaign-wide replace would change outside one encounter: the other encounters and
 * fights, and tokens other than the ones that encounter's rows placed. Empty when nothing there
 * uses the record.
 */
export function planElsewhere(
  bundle: { encounters: readonly Encounter[]; scenes: readonly Scene[] },
  encounterId: string,
  from: RecordIdentity,
  to: RecordTarget,
  live?: { encounterId: string; combatants: readonly Combatant[] } | null,
): ReplacePlan {
  const here = bundle.encounters.find((e) => e.id === encounterId);
  const own = new Set(
    (here?.combatants ?? []).filter((t) => refersTo(t.ref, from)).flatMap(templateTokenIds),
  );
  return planReplace(
    {
      encounters: bundle.encounters.filter((e) => e.id !== encounterId),
      scenes: bundle.scenes.map((s) => ({ ...s, tokens: s.tokens.filter((t) => !own.has(t.id)) })),
    },
    from,
    to,
    live && live.encounterId !== encounterId ? live : null,
  );
}
