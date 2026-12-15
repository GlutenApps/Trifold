import { ulid } from 'ulid';
import { create } from 'zustand';
import {
  HORDE_HIT_MEMBERS,
  hordeDamageTaken,
  hordeMemberDamage,
  hordeAttackGroups,
  hordeStanding,
  abilityModifier,
  advanceTurn,
  applyDamage,
  applyDeathSave,
  failedOnce,
  isStable,
  applyHealing,
  compareInitiative,
  concentrationDc,
  damageAfter,
  damageMultiplier,
  grantTempHp,
  multiattackReferences,
  rewindTurn,
  rollAttack,
  rollD20,
  numberedNames,
  rollInitiative,
  roll as rollDice,
  type RollMode,
  type SavePrompt,
} from '@trifold/rules';
import type {
  EncounterResult,
  Attack,
  Combatant,
  CombatantTemplate,
  CombatState,
  CompendiumRecord,
  ConditionDuration,
  Encounter,
  EntityRef,
  Feature,
  LogEntry,
  NPC,
  PCCard,
  RollButton,
  SaveCall,
  Token,
} from '@trifold/schema';
import { CAMPAIGN_SCHEMA_VERSION, nowIso, errorMessage } from '@trifold/schema';
import {
  buildCombatants,
  combatantFromMonster,
  combatantFromNpc,
  combatantFromPc,
  customCombatant,
  templateXp,
} from '../features/encounters/build';
import {
  replaceInCombatants,
  replaceInTemplates,
  retargetCombatants,
  splitToRecord,
  retargetToNpc,
  retargetToRecord,
  withTokenLink,
  withoutFighters,
  type RecordIdentity,
  type RecordTarget,
} from '../features/encounters/templates';
import { autoLink, sceneInPlay, type TokenLink } from '@trifold/rules';
import {
  cancelSave,
  COMBAT_NOTES_SLOT,
  encounterSlot,
  flushSave,
  scheduleSave,
} from './pendingSaves';
import { useCampaignStore } from './campaignStore';
import { recordFight } from '../features/campaign/sessionLog';
import { usePresenterStore } from './presenterStore';
import { facesText, useRollLogStore } from './rollLogStore';
import { useSceneStore } from './sceneStore';

/**
 * The live fight (DESIGN.md §6.4): one running encounter's CombatState plus the prompts around
 * it (save calls, pending damage, concentration). Every change autosaves to the encounter's
 * file through `encounters.saveState` after a short settle; the renderer never holds the only
 * copy for long. `end()` flushes the notes, writes the final state, then asks main to finish,
 * which carries PC and NPC HP over to their records (ADR 0012). During a fight the combatant's
 * hidden and dead flags are the truth and write through to its map token via the scene store.
 * Rolls made here land in the shared roll log with source `tracker`.
 */

/** A save call in progress: creature results auto-rolled, PC bonuses shown for the table. */
export interface SaveCallView {
  id: string;
  sourceId: string;
  sourceName: string;
  featureName: string;
  ability: string;
  dc: number;
  halfOnSuccess: boolean;
  creatures: Array<{ id: string; name: string; total: number; natural: number; success: boolean }>;
  pcs: Array<{ id: string; name: string; bonus: number }>;
}

/** Damage rolled from a stat block, waiting for the DM to pick a target (or dismiss it). */
export interface PendingDamage {
  id: string;
  sourceId: string;
  sourceName: string;
  featureName: string;
  label: string;
  /** To-hit summary, absent for damage-only attacks. */
  hit?: { total: number; natural: number; crit: boolean; fumble: boolean };
  parts: Array<{ amount: number; type?: string }>;
}

/** One target of a damage assignment: the full amount or half of it (rounded down, per part). */
export interface DamageTarget {
  id: string;
  share: 'full' | 'half';
  /** Members of a horde inside an area effect: each takes the damage (ADR 0052). */
  caught?: number;
}

interface CombatStoreState {
  encounterId: string | null;
  state: CombatState | null;
  records: Record<string, CompendiumRecord>;
  selectedId: string | null;
  missing: string[];
  savePrompts: SavePrompt[];
  saveCall: SaveCallView | null;
  /** Constitution saves to keep concentrating, one per combatant hit, newest last. */
  concentrationPrompts: ConcentrationPrompt[];
  pendingDamage: PendingDamage[];
  error: string | null;
  /** The fight that just ended, shown once in the Encounters tab until dismissed. */
  finished: { encounterId: string; result: EncounterResult } | null;

  begin(encounter: Encounter, pcs: PCCard[]): Promise<void>;
  resume(encounter: Encounter): Promise<void>;
  /**
   * Puts the loaded fight down without ending it (ADR 0022): its state is saved to the
   * encounter, which lists as in progress, and the tracker unloads. Any number of fights can be
   * paused; one is loaded at a time. False when the save failed and the fight stays loaded.
   */
  pause(): Promise<boolean>;
  leave(): void;
  dismissFinished(): void;
  clearError(): void;
  select(id: string | null): void;
  setInitiative(id: string, value: number | null): void;
  rollInitiativeFor(id: string): void;
  rollMissingInitiatives(): void;
  sortByInitiative(): void;
  next(): void;
  previous(): void;
  /**
   * Damage to one combatant, after resistances. On a horde it is one hit (felling at most three
   * members) or, with `caught` above 1, an area effect hurting each member caught (ADR 0052).
   */
  damage(id: string, amount: number, type?: string, caught?: number): void;
  heal(id: string, amount: number): void;
  tempHp(id: string, amount: number): void;
  /** Max HP as a player set it: current HP is kept within it. */
  setMaxHp(id: string, max: number): void;
  /** Temp HP as a number, not the take-the-higher rule `tempHp` follows. */
  setTempHp(id: string, temp: number): void;
  setAc(id: string, ac: number): void;
  /**
   * Runs store actions on behalf of a player's device (ADR 0043): their log lines start with the
   * device's name, so the DM can tell a player's change from their own.
   */
  fromDevice(label: string, run: () => void): void;
  /**
   * A player's summon joins the fight (ADR 0043): built from its token like any newcomer,
   * at the initiative given (its owner's, or none so the phone asks), and never added to the
   * encounter's list.
   */
  addSummon(token: Token, initiative: number | null, deviceLabel: string): Promise<void>;
  /** Takes the combatant tied to a token out of the fight, as a summon leaving play does. */
  removeByToken(tokenId: string, reason: string): void;
  addCondition(id: string, name: string, duration?: ConditionDuration, level?: number): void;
  removeCondition(id: string, conditionId: string): void;
  setConcentration(id: string, on: string | null): void;
  dismissConcentration(combatantId: string): void;
  dismissSavePrompt(index: number): void;
  deathSave(id: string): void;
  /**
   * Sets a downed PC's tally by hand: a save the player rolled at the table, or a correction.
   * Three successes is stable, three failures dead.
   */
  setDeathSaves(id: string, saves: { successes: number; failures: number }): void;
  /** Hidden and dead also reach the combatant's map token, so both views agree (ADR 0012). */
  toggleHidden(id: string): void;
  /** Shows the players the real name, or masks it again with `revealed: false`. */
  reveal(id: string, revealed?: boolean): void;
  markDead(id: string, dead: boolean): void;
  /** Ties a combatant to a map token (null unties); the fight's hidden and dead flags win. */
  linkToken(id: string, tokenId: string | null): void;
  /** Makes every link that needs no judgement between the fight and these tokens. */
  relinkTokens(tokens: readonly Token[]): void;
  /** Adds a fighter for a map token that matches no one in the fight, in initiative order. */
  addFromToken(token: Token): Promise<void>;
  /**
   * Adds a template's creatures, PC or NPC to the running fight in initiative order and keeps
   * it on the encounter; a PC or NPC already fighting is left alone.
   */
  addToFight(template: CombatantTemplate): Promise<void>;
  /**
   * Edits an encounter's DM notes; resolves when written. The running one's are saved with the
   * live state. `encounterId` (the running one by default) keeps a save that lands after Back
   * on the encounter it was typed for.
   */
  setNotes(notes: string, encounterId?: string): Promise<void>;
  /** Turns a creature into a named NPC whose HP carries between fights. */
  trackAsNpc(id: string): Promise<NPC | null>;
  /**
   * Save to compendium's "Use it in this encounter" while this fight is loaded: the row and its
   * fighters point at the saved record; HP, conditions and turn order stay.
   */
  retargetToRecord(templateId: string, target: RecordTarget): void;
  /**
   * Replace references while this fight is loaded: every row and fighter that uses `from` uses
   * `to` instead; labels, HP overrides, HP, conditions and turn order stay.
   */
  replaceRecord(from: RecordIdentity, to: RecordTarget): void;
  /**
   * "Just Goblin 2" at Save (ADR 0035): this fighter alone points at the saved record, in a row
   * of its own when its row has others; HP, conditions and turn order stay.
   */
  splitToRecord(combatantId: string, target: RecordTarget): void;
  /**
   * Deleting an NPC (ADR 0037) while this fight is loaded: every fighter and row it matches
   * leaves, the turn staying on the same fighter where it can.
   */
  removeWhere(test: (ref: EntityRef) => boolean): void;
  remove(id: string): void;
  move(id: string, direction: -1 | 1): void;
  useCounter(id: string, counterId: string, delta: number): void;
  spendRecharge(id: string, rechargeId: string): void;
  rollAttackFor(id: string, feature: Feature, attack: Attack, mode?: RollMode): void;
  /** Deals the parts to each target (halved per part for a half share) and logs who took what. */
  damageTargets(
    targets: DamageTarget[],
    parts: Array<{ amount: number; type?: string }>,
    source?: string,
    /** A critical hit: a PC at 0 HP fails two death saves. */
    crit?: boolean,
  ): void;
  applyPendingDamage(pendingId: string, targets: DamageTarget[]): void;
  dismissPendingDamage(pendingId: string): void;
  rollFeature(id: string, feature: Feature, button: RollButton): void;
  rollMultiattack(id: string, feature: Feature, mode?: RollMode): void;
  callSave(id: string, feature: Feature, save: SaveCall): void;
  applySaveDamage(amount: number, type: string | undefined, targets: DamageTarget[]): void;
  clearSaveCall(): void;
  end(): Promise<EncounterResult | null>;
}

/** A Constitution save to keep concentrating, after damage. */
export interface ConcentrationPrompt {
  combatantId: string;
  name: string;
  dc: number;
}

/** What one amount of damage did, for the concentration save after a whole hit. */
interface Hit {
  adjusted: number;
  landed: boolean;
  /** It counted as a downed PC's failed death save. */
  failedSave: boolean;
}

const LOG_LIMIT = 2000;

/** What `compareInitiative` orders a combatant by; `order` is its place in the list, for ties. */
const initiativeKey = (c: Combatant, order: number) => ({
  initiative: c.initiative,
  dexterity: c.dexterity,
  order,
  isLair: c.isLair,
});

export const useCombatStore = create<CombatStoreState>((set, get) => {
  const persist = () => {
    const { encounterId, state } = get();
    if (!encounterId) return;
    scheduleSave(
      'combat',
      () =>
        window.trifold.encounters.saveState(encounterId, state).catch((err: unknown) => {
          set({ error: errorMessage(err) });
        }),
      250,
    );
  };

  /**
   * The fight as it was before the last Next turn, kept in memory for one step so Previous turn
   * can undo it whole. Used only while the fight is still the one that Next left: any other change
   * makes a new state object, and Previous then only steps the turn back.
   */
  let lastNext: { before: CombatState; after: CombatState | null; prompts: SavePrompt[] } | null =
    null;

  /**
   * Writes the fight now, again until the file holds the store's latest: a change made while a
   * write was in flight (a player's HP from a phone, a key press) is written too, not left to a
   * timed save that would land after the fight was paused or ended.
   */
  const writeLatest = async (encounterId: string) => {
    let state = get().state;
    cancelSave('combat');
    let saved = await window.trifold.encounters.saveState(encounterId, state);
    for (let i = 0; i < 5 && get().encounterId === encounterId && get().state !== state; i++) {
      state = get().state;
      cancelSave('combat');
      saved = await window.trifold.encounters.saveState(encounterId, state);
    }
    cancelSave('combat');
    return { state, saved };
  };

  const update = (fn: (state: CombatState) => CombatState) => {
    const state = get().state;
    if (!state) return;
    set({ state: fn(state) });
    persist();
  };

  /** The fight drives the map: a token follows its combatant's hidden and dead flags. */
  const syncToken = (c: Combatant) => {
    if (c.tokenId)
      useSceneStore.getState().patchTokenAnywhere(c.tokenId, { hidden: c.hidden, dead: c.dead });
  };

  const patchCombatant = (id: string, fn: (c: Combatant) => Combatant) => {
    let changed: Combatant | null = null;
    update((s) => ({
      ...s,
      combatants: s.combatants.map((c) => {
        if (c.id !== id) return c;
        const next = fn(c);
        if (next.tokenId && (next.hidden !== c.hidden || next.dead !== c.dead)) changed = next;
        return next;
      }),
    }));
    if (changed) syncToken(changed);
  };

  /** Where the running fight's tokens live: the live map, else the map the encounter sits on. */
  const mapInPlay = (encounter: Pick<Encounter, 'sceneId'> | null) =>
    sceneInPlay(
      useCampaignStore.getState().current?.scenes ?? [],
      usePresenterStore.getState().state.scene?.id ?? null,
      encounter,
    );

  const currentEncounter = (): Encounter | null => {
    const { encounterId } = get();
    return (
      useCampaignStore.getState().current?.encounters.find((e) => e.id === encounterId) ?? null
    );
  };

  /**
   * Saves an encounter edit made mid-fight with the live state, so nothing stale is written. The
   * store takes the edit at once, so a second edit before the save returns builds on this one.
   */
  const saveEncounterEdit = (patch: Partial<Pick<Encounter, 'combatants' | 'notes'>>) => {
    const encounter = currentEncounter();
    if (!encounter) return;
    const next = { ...encounter, ...patch, state: get().state, updatedAt: nowIso() };
    const campaign = useCampaignStore.getState();
    campaign.putEncounter(next);
    return campaign.saveEncounter(next);
  };
  const saveTemplates = (combatants: Encounter['combatants']) => saveEncounterEdit({ combatants });

  const rememberLinks = (links: readonly TokenLink[]) => {
    const encounter = currentEncounter();
    const combatants = get().state?.combatants ?? [];
    if (!encounter || links.length === 0) return;
    let templates = encounter.combatants;
    for (const link of links) {
      const c = combatants.find((x) => x.id === link.combatantId);
      if (c) templates = withTokenLink(templates, c, link.tokenId);
    }
    saveTemplates(templates);
  };

  const applyLinks = (links: readonly TokenLink[]) => {
    if (links.length === 0) return;
    const byCombatant = new Map(links.map((l) => [l.combatantId, l.tokenId]));
    const taken = new Set(links.map((l) => l.tokenId));
    update((s) => ({
      ...s,
      combatants: s.combatants.map((c) => {
        const tokenId = byCombatant.get(c.id);
        if (tokenId) return { ...c, tokenId };
        if (c.tokenId && taken.has(c.tokenId)) {
          const { tokenId: _moved, ...rest } = c;
          return rest;
        }
        return c;
      }),
    }));
    for (const c of get().state?.combatants ?? []) if (byCombatant.has(c.id)) syncToken(c);
    rememberLinks(links);
  };

  /**
   * Names for creatures joining a fight that may already hold some of the same: numbering
   * continues after the ones present, so a second pair of goblins becomes Goblin 3 and 4.
   */
  const namesFor = (base: string, quantity: number): string[] => {
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const numbered = new RegExp(`^${escaped} \\d+$`);
    const taken = (get().state?.combatants ?? []).filter(
      (c) => c.name === base || numbered.test(c.name),
    ).length;
    if (taken === 0) return numberedNames(base, quantity);
    return Array.from({ length: quantity }, (_, i) => `${base} ${taken + i + 1}`);
  };

  /** Combatants for a template added mid-fight, with their records fetched and cached. */
  const buildFor = async (template: CombatantTemplate): Promise<Combatant[]> => {
    const campaign = useCampaignStore.getState().current;
    const ref = template.ref;
    const fetchMonster = async (recordId: string) => {
      const found = await window.trifold.compendium.get(recordId).catch(() => null);
      if (found?.kind !== 'monster') return undefined;
      set({ records: { ...get().records, [found.id]: found } });
      return found;
    };
    if (ref.kind === 'pc') {
      const pc = campaign?.pcs.find((p) => p.id === ref.pcId);
      return pc ? [combatantFromPc(pc, template)] : [];
    }
    if (ref.kind === 'npc') {
      const npc = campaign?.npcs.find((n) => n.id === ref.npcId);
      if (!npc) return [];
      const record = npc.recordRef ? await fetchMonster(npc.recordRef.recordId) : undefined;
      const bonus = record
        ? (record.data.initiativeBonus ?? abilityModifier(record.data.abilities.dex))
        : 0;
      return [combatantFromNpc(npc, record, template, rollInitiative(bonus, 'normal'))];
    }
    const names = namesFor(template.label || ref.name, template.quantity);
    const record = ref.kind === 'record' ? await fetchMonster(ref.ref.recordId) : undefined;
    if (!record) return names.map((name) => customCombatant(template, name));
    const bonus = record.data.initiativeBonus ?? abilityModifier(record.data.abilities.dex);
    // Every creature rolls its own initiative (ADR 0047).
    return names.map((name) =>
      combatantFromMonster(record, template, name, rollInitiative(bonus, 'normal')),
    );
  };

  /** Puts a newcomer where its initiative belongs without reordering anyone else. */
  const insertCombatant = (c: Combatant) => {
    update((s) => {
      let at = s.combatants.length;
      if (c.initiative !== null) {
        const found = s.combatants.findIndex(
          (x, i) =>
            compareInitiative(initiativeKey(c, s.combatants.length), initiativeKey(x, i)) < 0,
        );
        if (found !== -1) at = found;
      }
      const combatants = [...s.combatants];
      combatants.splice(at, 0, c);
      const turnIndex = s.turnIndex >= 0 && at <= s.turnIndex ? s.turnIndex + 1 : s.turnIndex;
      return { ...s, combatants, turnIndex };
    });
  };

  const find = (id: string): Combatant | undefined =>
    get().state?.combatants.find((c) => c.id === id);

  /**
   * After fighters leave: the selection, save and concentration prompts and rolled damage that
   * named them go too, so no banner reads a save "against" nobody.
   */
  const forgetLeftFighters = () => {
    const ids = new Set(get().state?.combatants.map((c) => c.id) ?? []);
    const { selectedId, savePrompts, concentrationPrompts, pendingDamage } = get();
    set({
      selectedId: selectedId && ids.has(selectedId) ? selectedId : null,
      savePrompts: savePrompts.filter((p) => ids.has(p.combatantId)),
      concentrationPrompts: concentrationPrompts.filter((p) => ids.has(p.combatantId)),
      pendingDamage: pendingDamage.filter((p) => ids.has(p.sourceId)),
    });
  };

  let logPrefix = '';
  const log = (
    kind: LogEntry['kind'],
    rawText: string,
    actorId?: string,
    detail?: Record<string, unknown>,
  ) => {
    const text = logPrefix + rawText;
    update((s) => ({
      ...s,
      log: [
        ...s.log.slice(-(LOG_LIMIT - 1)),
        {
          id: ulid(),
          at: nowIso(),
          round: s.round,
          kind,
          text,
          ...(actorId ? { actorId } : {}),
          ...(detail ? { detail } : {}),
        },
      ],
    }));
  };

  const loadRecords = async (state: CombatState | null, encounter: Encounter) => {
    const ids = new Set<string>();
    const npcs = useCampaignStore.getState().current?.npcs ?? [];
    for (const t of encounter.combatants) {
      if (t.ref.kind === 'record') ids.add(t.ref.ref.recordId);
      if (t.ref.kind === 'npc') {
        const npcId = t.ref.npcId;
        const recordId = npcs.find((n) => n.id === npcId)?.recordRef?.recordId;
        if (recordId) ids.add(recordId);
      }
    }
    for (const c of state?.combatants ?? []) if (c.recordId) ids.add(c.recordId);
    const records: Record<string, CompendiumRecord> = {};
    await Promise.all(
      [...ids].map(async (id) => {
        const r = await window.trifold.compendium.get(id).catch(() => null);
        if (r) records[id] = r;
        else {
          const t = encounter.combatants.find(
            (x) => x.ref.kind === 'record' && x.ref.ref.recordId === id,
          );
          if (t?.ref.kind === 'record') {
            const alt = await window.trifold.compendium
              .findByKey('monster', t.ref.ref.key)
              .catch(() => []);
            const match =
              alt.find((a) => t.ref.kind === 'record' && a.edition === t.ref.ref.edition) ?? alt[0];
            if (match) records[id] = match;
          }
        }
      }),
    );
    return records;
  };

  const enemyXpOf = (encounter: Encounter | null) =>
    (encounter?.combatants ?? [])
      .filter((t) => t.role === 'enemy')
      .reduce((sum, t) => sum + templateXp(t), 0);

  /** One amount of damage to one combatant: HP, death and the log line. No concentration save. */
  const hurt = (
    id: string,
    amount: number,
    type: string | undefined,
    caught: number,
    /** Whether this part may count as the hit's failed death save (one per hit, not per part). */
    mayFailSave: boolean,
    /** A critical hit, which counts as two failures. */
    crit = false,
  ): Hit | null => {
    const c = find(id);
    if (!c || amount <= 0) return null;
    const mult = damageMultiplier(type, {
      vulnerabilities: c.damageVulnerabilities,
      resistances: c.damageResistances,
      immunities: c.damageImmunities,
    });
    // A horde takes one hit as felling at most three members, and an area effect as each member
    // caught taking it (ADR 0052), after its resistances.
    let hordeNote = '';
    let outcome = applyDamage(c.hp, damageAfter(amount, mult));
    if (c.horde) {
      const taken = hordeDamageTaken(outcome.adjusted, caught, c.horde, c.hp.current);
      if (caught > 1) hordeNote = `, ${caught} members caught`;
      else if (taken < outcome.adjusted) hordeNote = `, one hit fells at most ${HORDE_HIT_MEMBERS}`;
      outcome = applyDamage(c.hp, taken, 1);
    }
    const isPc = c.ref.kind === 'pc';
    const droppedTo0 = outcome.hp.current === 0 && c.hp.current > 0;
    // Damage to a PC already down is a failed death save, and ends being stable.
    const hitWhileDown =
      mayFailSave && isPc && !c.dead && c.hp.current === 0 && outcome.adjusted > 0;
    const downSaves = hitWhileDown ? failedOnce(c.deathSaves, crit ? 2 : 1) : null;
    patchCombatant(id, (x) => ({
      ...x,
      hp: outcome.hp,
      ...(droppedTo0 && isPc ? { deathSaves: { successes: 0, failures: 0 } } : {}),
      ...(downSaves
        ? downSaves.failures >= 3
          ? { deathSaves: null, dead: true }
          : { deathSaves: downSaves }
        : {}),
      ...(droppedTo0 && !isPc ? { dead: true } : {}),
      ...(droppedTo0 ? { concentrating: null } : {}),
    }));
    const why =
      mult.reason === 'normal'
        ? ''
        : ` (${mult.reason}${mult.qualified ? ', qualified' : ''} → ${outcome.adjusted})`;
    log(
      'damage',
      `${c.name} takes ${amount}${type ? ` ${type}` : ''} damage${why}${hordeNote ? ` (${outcome.adjusted} to the horde${hordeNote})` : ''}${outcome.absorbedByTemp ? `, ${outcome.absorbedByTemp} absorbed by temp HP` : ''} → ${outcome.hp.current}/${outcome.hp.max}${droppedTo0 ? (isPc ? ' — down!' : ' — dead') : ''}${downSaves ? (downSaves.failures >= 3 ? ' — a third failed death save: dead' : ` — a failed death save (${downSaves.failures} of 3)`) : ''}${outcome.massive ? ' (massive damage: instant death if it exceeded max HP)' : ''}`,
      id,
    );
    return {
      adjusted: outcome.adjusted,
      landed: outcome.dealt + outcome.absorbedByTemp > 0,
      failedSave: downSaves !== null,
    };
  };

  /**
   * One Constitution save for everything one hit did to a concentrating combatant: half the total
   * of its parts, not of the last part. A combatant it dropped, or no longer concentrating, has none.
   */
  const promptConcentration = (id: string, hits: Hit[]) => {
    const c = find(id);
    const others = get().concentrationPrompts.filter((p) => p.combatantId !== id);
    if (!c?.concentrating) {
      if (others.length !== get().concentrationPrompts.length)
        set({ concentrationPrompts: others });
      return;
    }
    const landed = hits.filter((h) => h.landed);
    if (!landed.length) return;
    const total = landed.reduce((n, h) => n + h.adjusted, 0);
    set({
      concentrationPrompts: [
        ...others,
        { combatantId: id, name: c.name, dc: concentrationDc(total) },
      ],
    });
  };

  return {
    encounterId: null,
    state: null,
    records: {},
    selectedId: null,
    missing: [],
    savePrompts: [],
    saveCall: null,
    concentrationPrompts: [],
    pendingDamage: [],
    error: null,
    finished: null,

    async begin(encounter, pcs) {
      // Another loaded fight waits in progress; starting the loaded one again replaces it.
      const loaded = get().encounterId;
      if (loaded && loaded !== encounter.id && !(await get().pause())) return;
      // A builder edit still waiting would write the encounter without its fight.
      cancelSave(encounterSlot(encounter.id));
      const records = await loadRecords(null, encounter);
      const map = new Map(Object.entries(records));
      const npcs = useCampaignStore.getState().current?.npcs ?? [];
      const built = buildCombatants(encounter, pcs, map, { npcs });
      // Tokens already on the map in play are the players' view at this moment: tie the fight
      // to them and start from what they show (ADR 0012). From here on the fight drives them.
      const tokens = mapInPlay(encounter)?.tokens ?? [];
      const links = autoLink(built.combatants, tokens);
      const linked = new Map(links.map((l) => [l.combatantId, l.tokenId]));
      built.combatants = built.combatants.map((c) => {
        const tokenId = linked.get(c.id) ?? c.tokenId;
        const token = tokenId ? tokens.find((t) => t.id === tokenId) : undefined;
        if (!token) return c;
        return { ...c, tokenId: token.id, hidden: token.hidden, dead: c.dead || token.dead };
      });
      const state: CombatState = {
        round: 0,
        turnIndex: -1,
        combatants: [...built.combatants].sort((a, b) =>
          compareInitiative(
            initiativeKey(a, built.combatants.indexOf(a)),
            initiativeKey(b, built.combatants.indexOf(b)),
          ),
        ),
        log: [],
        ...(built.hasLair ? { lairInitiative: 20 } : {}),
        startedAt: nowIso(),
      };
      set({
        encounterId: encounter.id,
        state,
        records,
        missing: built.missing,
        selectedId: state.combatants[0]?.id ?? null,
        savePrompts: [],
        saveCall: null,
        concentrationPrompts: [],
        // Damage rolled in the fight this one replaces is not this fight's to place.
        pendingDamage: [],
        error: null,
        finished: null,
      });
      // Saved at once, so the encounter lists as in progress even if the DM backs out now.
      persist();
      log('note', `Combat prepared: ${state.combatants.length} combatants`);
      rememberLinks(links);
    },

    async resume(encounter) {
      if (!encounter.state) return;
      if (get().encounterId === encounter.id) return;
      if (get().encounterId && !(await get().pause())) return;
      const records = await loadRecords(encounter.state, encounter);
      // The hold button went with ADR 0012. A fight saved before that could still carry
      // `held`, and with no way to release it Next would skip that combatant forever.
      const state: CombatState = {
        ...encounter.state,
        combatants: encounter.state.combatants.map((c) => (c.held ? { ...c, held: false } : c)),
      };
      set({
        encounterId: encounter.id,
        state,
        records,
        missing: [],
        selectedId:
          encounter.state.combatants[encounter.state.turnIndex]?.id ??
          encounter.state.combatants[0]?.id ??
          null,
        savePrompts: [],
        saveCall: null,
        concentrationPrompts: [],
        error: null,
        finished: null,
      });
    },

    async pause() {
      const { encounterId } = get();
      if (!encounterId) return true;
      // Notes typed a moment ago land with this fight, as end() writes them (ADR 0015).
      await flushSave(COMBAT_NOTES_SLOT);
      // The settle timer would write the same state; written now, awaited, so the list is current.
      try {
        const { saved } = await writeLatest(encounterId);
        useCampaignStore.getState().putEncounter(saved);
      } catch (err) {
        // Keep the fight loaded rather than drop state that did not reach the disk.
        set({ error: errorMessage(err) });
        return false;
      }
      // Another fight may have loaded while the write was in flight.
      if (get().encounterId === encounterId) get().leave();
      return true;
    },

    leave() {
      lastNext = null;
      set({
        encounterId: null,
        state: null,
        records: {},
        selectedId: null,
        savePrompts: [],
        saveCall: null,
        concentrationPrompts: [],
        pendingDamage: [],
      });
    },

    dismissFinished() {
      set({ finished: null });
    },

    clearError() {
      set({ error: null });
    },

    select(id) {
      set({ selectedId: id });
    },

    setInitiative(id, value) {
      patchCombatant(id, (c) => ({ ...c, initiative: value }));
    },

    rollInitiativeFor(id) {
      const c = find(id);
      if (!c) return;
      const surprised = c.conditions.some((x) => /^surprised$/i.test(x.name));
      const value = rollInitiative(c.initiativeBonus, surprised ? 'disadvantage' : 'normal');
      patchCombatant(id, (x) => ({ ...x, initiative: value }));
      log(
        'roll',
        `${c.name} rolls initiative: ${value}${surprised ? ' (surprised, disadvantage)' : ''}`,
        id,
      );
    },

    rollMissingInitiatives() {
      for (const c of get().state?.combatants ?? [])
        if (c.initiative === null) get().rollInitiativeFor(c.id);
    },

    sortByInitiative() {
      update((s) => {
        const active = s.combatants[s.turnIndex]?.id;
        const sorted = [...s.combatants].sort((a, b) =>
          compareInitiative(
            initiativeKey(a, s.combatants.indexOf(a)),
            initiativeKey(b, s.combatants.indexOf(b)),
          ),
        );
        const turnIndex = active ? sorted.findIndex((c) => c.id === active) : s.turnIndex;
        return { ...s, combatants: sorted, turnIndex };
      });
    },

    next() {
      const s = get().state;
      if (!s) return;
      const result = advanceTurn(s);
      set({
        state: { ...s, ...result.state },
        savePrompts: [...get().savePrompts, ...result.savePrompts],
        selectedId: result.state.combatants[result.state.turnIndex]?.id ?? get().selectedId,
      });
      persist();
      for (const e of result.events)
        log(e.kind === 'turn' ? 'turn' : 'condition', e.text, e.combatantId || undefined);
      lastNext = { before: s, after: get().state, prompts: result.savePrompts };
    },

    previous() {
      const undo = lastNext;
      lastNext = null;
      // The save prompts the last Next raised go with it: Next raises them again.
      if (undo?.prompts.length)
        set({ savePrompts: get().savePrompts.filter((p) => !undo.prompts.includes(p)) });
      if (undo && get().state === undo.after) {
        // Nothing has changed since that Next: put the fight back as it was, so the turn it
        // started (round counters, turn counters, recharge rolls) runs once when Next comes again.
        set({ state: undo.before });
        persist();
      } else {
        update((s) => ({ ...s, ...rewindTurn(s) }));
      }
      const s = get().state;
      const active = s?.combatants[s.turnIndex];
      if (active) set({ selectedId: active.id });
    },

    damage(id, amount, type, caught = 1) {
      const hit = hurt(id, amount, type, caught, true);
      if (hit) promptConcentration(id, [hit]);
    },

    heal(id, amount) {
      const c = find(id);
      if (!c || amount <= 0) return;
      const hp = applyHealing(c.hp, amount);
      patchCombatant(id, (x) => ({ ...x, hp, dead: false, deathSaves: null }));
      log('heal', `${c.name} regains ${amount} HP → ${hp.current}/${hp.max}`, id);
    },

    tempHp(id, amount) {
      const c = find(id);
      if (!c || amount <= 0) return;
      patchCombatant(id, (x) => ({ ...x, hp: grantTempHp(x.hp, amount) }));
      log('heal', `${c.name} gains ${amount} temporary HP`, id);
    },

    setMaxHp(id, max) {
      const c = find(id);
      if (!c || max < 1 || max === c.hp.max) return;
      patchCombatant(id, (x) => ({
        ...x,
        hp: { ...x.hp, max, current: Math.min(x.hp.current, max) },
      }));
      log('note', `${c.name}'s max HP is now ${max}`, id);
    },

    setTempHp(id, temp) {
      const c = find(id);
      if (!c || temp < 0 || temp === c.hp.temp) return;
      patchCombatant(id, (x) => ({ ...x, hp: { ...x.hp, temp } }));
      log('heal', `${c.name} has ${temp} temporary HP`, id);
    },

    setAc(id, ac) {
      const c = find(id);
      if (!c || ac === c.ac) return;
      patchCombatant(id, (x) => ({ ...x, ac }));
      log('note', `${c.name}'s AC is now ${ac}`, id);
    },

    fromDevice(label, run) {
      const before = logPrefix;
      logPrefix = `${label}: `;
      try {
        run();
      } finally {
        logPrefix = before;
      }
    },

    addCondition(id, name, duration, level) {
      const c = find(id);
      if (!c) return;
      const immune = c.conditionImmunities.some((x) => x.toLowerCase() === name.toLowerCase());
      patchCombatant(id, (x) => ({
        ...x,
        conditions: [
          ...x.conditions.filter(
            (k) =>
              !(k.name.toLowerCase() === name.toLowerCase() && name.toLowerCase() === 'exhaustion'),
          ),
          {
            id: ulid(),
            name,
            ...(level ? { level } : {}),
            ...(duration ? { duration } : {}),
            appliedRound: get().state?.round ?? 0,
          },
        ],
      }));
      log(
        'condition',
        `${c.name}: ${name}${level ? ` ${level}` : ''} applied${immune ? ' (immune to this condition!)' : ''}`,
        id,
      );
    },

    removeCondition(id, conditionId) {
      const c = find(id);
      const cond = c?.conditions.find((x) => x.id === conditionId);
      patchCombatant(id, (x) => ({
        ...x,
        conditions: x.conditions.filter((k) => k.id !== conditionId),
      }));
      if (c && cond) log('condition', `${c.name}: ${cond.name} removed`, id);
    },

    setConcentration(id, on) {
      const c = find(id);
      if (!c) return;
      patchCombatant(id, (x) => ({
        ...x,
        concentrating: on ? { on, since: get().state?.round ?? 0 } : null,
      }));
      log('note', on ? `${c.name} concentrates on ${on}` : `${c.name} stops concentrating`, id);
    },

    dismissConcentration(combatantId) {
      set({
        concentrationPrompts: get().concentrationPrompts.filter(
          (p) => p.combatantId !== combatantId,
        ),
      });
    },

    dismissSavePrompt(index) {
      set({ savePrompts: get().savePrompts.filter((_, i) => i !== index) });
    },

    deathSave(id) {
      const c = find(id);
      if (!c || !c.deathSaves || isStable(c.deathSaves)) return;
      const natural = rollD20(0).natural;
      const outcome = applyDeathSave(c.deathSaves, natural);
      const failures = c.deathSaves.failures;
      patchCombatant(id, (x) => ({
        ...x,
        // Stable is kept as three successes, as on the character sheet, until damage or healing.
        deathSaves:
          outcome.revived || outcome.dead
            ? null
            : outcome.stable
              ? { successes: 3, failures }
              : outcome.saves,
        ...(outcome.revived ? { hp: { ...x.hp, current: 1 } } : {}),
        dead: outcome.dead,
      }));
      log(
        'death',
        `${c.name} death save: ${natural} → ${outcome.revived ? 'natural 20, back up with 1 HP' : outcome.dead ? 'dead' : outcome.stable ? 'stable' : `${outcome.saves.successes} successes, ${outcome.saves.failures} failures`}`,
        id,
      );
    },

    setDeathSaves(id, saves) {
      const c = find(id);
      if (!c || c.dead || !c.deathSaves) return;
      const successes = Math.max(0, Math.min(3, Math.round(saves.successes)));
      const failures = Math.max(0, Math.min(3, Math.round(saves.failures)));
      const dead = failures >= 3;
      patchCombatant(id, (x) => ({
        ...x,
        deathSaves: dead ? null : { successes, failures },
        ...(dead ? { dead: true, concentrating: null } : {}),
      }));
      log(
        'death',
        `${c.name} death saves set by hand: ${dead ? 'dead' : successes >= 3 ? 'stable' : `${successes} successes, ${failures} failures`}`,
        id,
      );
    },

    toggleHidden(id) {
      patchCombatant(id, (x) => ({ ...x, hidden: !x.hidden }));
    },

    reveal(id, revealed = true) {
      patchCombatant(id, (x) => ({ ...x, revealed }));
    },

    markDead(id, dead) {
      const c = find(id);
      patchCombatant(id, (x) => ({
        ...x,
        dead,
        ...(dead
          ? { deathSaves: null, concentrating: null }
          : // A PC marked alive at 0 HP is down, making death saves from a fresh tally.
            x.ref.kind === 'pc' && x.hp.current === 0 && !x.deathSaves
            ? { deathSaves: { successes: 0, failures: 0 } }
            : {}),
      }));
      if (c) log('death', `${c.name} marked ${dead ? 'dead' : 'alive'}`, id);
    },

    linkToken(id, tokenId) {
      const c = find(id);
      if (!c) return;
      if (tokenId) {
        applyLinks([{ combatantId: id, tokenId }]);
        return;
      }
      if (!c.tokenId) return;
      update((s) => ({
        ...s,
        combatants: s.combatants.map((x) => {
          if (x.id !== id) return x;
          const { tokenId: _gone, ...rest } = x;
          return rest;
        }),
      }));
      const encounter = currentEncounter();
      if (encounter) saveTemplates(withTokenLink(encounter.combatants, c, null));
    },

    relinkTokens(tokens) {
      const s = get().state;
      if (!s) return;
      applyLinks(autoLink(s.combatants, tokens));
    },

    async addFromToken(token) {
      if (!get().state || token.kind === 'marker') return;
      const template: CombatantTemplate = {
        id: ulid(),
        ref: token.ref,
        label: token.label,
        quantity: 1,
        role: token.role,
        hidden: token.hidden,
        tokenId: token.id,
      };
      const built = await buildFor(template);
      for (const c of built) {
        const joined = { ...c, hidden: token.hidden, dead: c.dead || token.dead };
        insertCombatant(joined);
        log('note', `${joined.name} joins the fight`, joined.id);
      }
      const encounter = currentEncounter();
      if (encounter && built.length) saveTemplates([...encounter.combatants, template]);
    },

    async addSummon(token, initiative, deviceLabel) {
      if (!get().state) return;
      const template: CombatantTemplate = {
        id: ulid(),
        ref: token.ref,
        label: token.label,
        quantity: 1,
        role: token.role,
        hidden: false,
        tokenId: token.id,
      };
      const built = await buildFor(template);
      for (const c of built) {
        const summon = token.summon;
        const joined: Combatant = {
          ...c,
          initiative,
          ...(summon
            ? { hp: { ...summon.hp }, ac: summon.ac, conditions: [...(summon.conditions ?? [])] }
            : {}),
          tokenId: token.id,
        };
        insertCombatant(joined);
        log('note', `${deviceLabel}: ${joined.name} is summoned`, joined.id);
      }
    },

    removeByToken(tokenId, reason) {
      const c = get().state?.combatants.find((x) => x.tokenId === tokenId);
      if (!c) return;
      log('note', `${c.name} ${reason}`, c.id);
      get().remove(c.id);
    },

    async addToFight(template) {
      const s = get().state;
      if (!s) return;
      const present = (c: Combatant) =>
        (template.ref.kind === 'pc' && c.ref.kind === 'pc' && c.ref.pcId === template.ref.pcId) ||
        (template.ref.kind === 'npc' && c.ref.kind === 'npc' && c.ref.npcId === template.ref.npcId);
      if (s.combatants.some(present)) return;
      const built = await buildFor(template);
      // Added meanwhile by a second call close behind this one: once is enough.
      if (get().state?.combatants.some(present)) return;
      for (const c of built) {
        insertCombatant(c);
        log('note', `${c.name} joins the fight`, c.id);
      }
      if (built.length === 0) return;
      const encounter = currentEncounter();
      if (encounter) saveTemplates([...encounter.combatants, template]);
      // A newcomer may already have a token waiting on the map in play.
      const tokens = mapInPlay(encounter)?.tokens ?? [];
      if (tokens.length) applyLinks(autoLink(get().state?.combatants ?? [], tokens));
    },

    async setNotes(notes, encounterId = get().encounterId ?? undefined) {
      if (encounterId === get().encounterId) {
        const encounter = currentEncounter();
        if (!encounter || encounter.notes === notes) return;
        await saveEncounterEdit({ notes });
        return;
      }
      // The fight was left before the save ran: write the encounter as it was stored.
      const campaign = useCampaignStore.getState();
      const encounter = campaign.current?.encounters.find((e) => e.id === encounterId);
      if (!encounter || encounter.notes === notes) return;
      const next = { ...encounter, notes, updatedAt: nowIso() };
      campaign.putEncounter(next);
      await campaign.saveEncounter(next);
    },

    async trackAsNpc(id) {
      const c = find(id);
      if (!c || c.isLair || c.ref.kind === 'pc' || c.ref.kind === 'npc') return null;
      const npc = await useCampaignStore.getState().saveNpc({
        schemaVersion: CAMPAIGN_SCHEMA_VERSION,
        id: '',
        name: c.name,
        ...(c.ref.kind === 'record' ? { recordRef: c.ref.ref } : {}),
        role: '',
        location: '',
        notes: '',
        isAlive: !c.dead,
        hp: { current: c.hp.current, max: c.hp.max, temp: c.hp.temp },
        createdAt: '',
        updatedAt: '',
      });
      if (!npc) return null;
      patchCombatant(id, (x) => ({ ...x, ref: { kind: 'npc', npcId: npc.id, name: npc.name } }));
      log('note', `${c.name} is now tracked as an NPC; HP carries to the next fight`, id);
      const encounter = currentEncounter();
      if (encounter)
        saveTemplates(retargetToNpc(encounter.combatants, c.templateId, npc, c.tokenId));
      return npc;
    },

    retargetToRecord(templateId, target) {
      update((s) => ({ ...s, combatants: retargetCombatants(s.combatants, templateId, target) }));
      const encounter = currentEncounter();
      if (encounter) saveTemplates(retargetToRecord(encounter.combatants, templateId, target));
    },

    splitToRecord(combatantId, target) {
      const c = find(combatantId);
      const encounter = currentEncounter();
      if (!c || !c.templateId || !encounter) return;
      const split = splitToRecord(encounter.combatants, c.templateId, target, c.tokenId);
      patchCombatant(combatantId, (x) => ({
        ...x,
        ref: target.ref,
        recordId: target.ref.ref.recordId,
        templateId: split.rowId,
      }));
      saveTemplates(split.templates);
    },

    replaceRecord(from, to) {
      update((s) => ({ ...s, combatants: replaceInCombatants(s.combatants, from, to) }));
      const encounter = currentEncounter();
      if (encounter) saveTemplates(replaceInTemplates(encounter.combatants, from, to));
    },

    removeWhere(test) {
      update((s) => withoutFighters(s, test));
      forgetLeftFighters();
      const encounter = currentEncounter();
      if (encounter) saveTemplates(encounter.combatants.filter((t) => !test(t.ref)));
    },

    remove(id) {
      update((s) => {
        const index = s.combatants.findIndex((c) => c.id === id);
        const combatants = s.combatants.filter((c) => c.id !== id);
        let turnIndex = s.turnIndex;
        if (index !== -1 && index < turnIndex) turnIndex -= 1;
        if (turnIndex >= combatants.length) turnIndex = combatants.length - 1;
        return { ...s, combatants, turnIndex };
      });
      forgetLeftFighters();
    },

    move(id, direction) {
      update((s) => {
        const i = s.combatants.findIndex((c) => c.id === id);
        const j = i + direction;
        if (i === -1 || j < 0 || j >= s.combatants.length) return s;
        const combatants = [...s.combatants];
        [combatants[i], combatants[j]] = [combatants[j]!, combatants[i]!];
        const active = s.combatants[s.turnIndex]?.id;
        return {
          ...s,
          combatants,
          turnIndex: active ? combatants.findIndex((c) => c.id === active) : s.turnIndex,
        };
      });
    },

    useCounter(id, counterId, delta) {
      patchCombatant(id, (x) => ({
        ...x,
        counters: x.counters.map((k) =>
          k.id === counterId
            ? { ...k, current: Math.max(0, Math.min(k.max, k.current + delta)) }
            : k,
        ),
      }));
    },

    spendRecharge(id, rechargeId) {
      const c = find(id);
      const r = c?.recharges.find((x) => x.id === rechargeId);
      patchCombatant(id, (x) => ({
        ...x,
        recharges: x.recharges.map((k) => (k.id === rechargeId ? { ...k, available: false } : k)),
      }));
      if (c && r) log('note', `${c.name} uses ${r.featureName}`, id);
    },

    rollAttackFor(id, feature, attack, mode = 'normal') {
      const c = find(id);
      if (!c) return;
      // A horde attacks once for every three members standing, each roll with its members' damage
      // (ADR 0052); a lone creature once.
      const standing = c.horde ? hordeStanding(c.hp.current, c.horde.memberHp, c.horde.size) : 1;
      const groups = c.horde ? hordeAttackGroups(standing) : [1];
      if (groups.length === 0) groups.push(1);
      // A tiny creature's bite counts as 1d4 in a horde, as a swarm's do (ADR 0052).
      const swarmed =
        c.horde && attack.damage ? { ...attack, damage: hordeMemberDamage(attack.damage) } : attack;
      groups.forEach((members, gi) => {
        const result = rollAttack(swarmed, mode, Math.random, members);
        const hit = result.toHit;
        const parts: string[] = [];
        if (attack.toHit !== undefined) {
          parts.push(
            `to hit ${hit.total} (d20 ${hit.faces.join('/')}${hit.modifier ? ` ${hit.modifier >= 0 ? '+' : ''}${hit.modifier}` : ''})${result.crit ? ' CRIT' : result.fumble ? ' natural 1' : ''}`,
          );
        }
        if (result.damage)
          parts.push(
            `${result.damage.total} ${attack.damageType ?? ''} damage (${facesText(result.damage)}${result.damage.crit ? ', dice doubled' : ''})`.replace(
              '  ',
              ' ',
            ),
          );
        for (const x of result.extraDamage)
          parts.push(`+${x.total} ${x.damageType ?? ''} (${facesText(x)})`);
        const modeText = attack.toHit !== undefined && mode !== 'normal' ? ` with ${mode}` : '';
        const groupText =
          groups.length > 1 ? `group ${gi + 1} of ${groups.length}: ${members} members, ` : '';
        const hordeText =
          c.horde && result.damage ? ` (${groupText}${standing} of ${c.horde.size} standing)` : '';
        const text = `${c.name} — ${feature.displayName} [${attack.label}]${modeText}${hordeText}: ${parts.join('; ')}`;
        log('attack', text, id);
        const damageParts: PendingDamage['parts'] = [];
        if (result.damage) {
          damageParts.push({
            amount: result.damage.total,
            ...(attack.damageType ? { type: attack.damageType } : {}),
          });
        }
        for (const x of result.extraDamage) {
          damageParts.push({ amount: x.total, ...(x.damageType ? { type: x.damageType } : {}) });
        }
        if (damageParts.length > 0) {
          const hitInfo =
            attack.toHit !== undefined
              ? {
                  hit: {
                    total: hit.total,
                    natural: hit.natural,
                    crit: result.crit,
                    fumble: result.fumble,
                  },
                }
              : {};
          set({
            pendingDamage: [
              ...get().pendingDamage,
              {
                id: ulid(),
                sourceId: id,
                sourceName: c.name,
                featureName: feature.displayName,
                label: groups.length > 1 ? `${attack.label} · group ${gi + 1}` : attack.label,
                ...hitInfo,
                parts: damageParts,
              },
            ],
          });
        }
        useRollLogStore.getState().add({
          kind: 'attack',
          label: `${feature.displayName} (${c.name})`,
          expression: attack.damage ?? 'd20',
          total: result.damage?.total ?? hit.total,
          faces: parts.join('; '),
          actor: c.name,
          source: 'tracker',
          ...(get().encounterId ? { encounterId: get().encounterId! } : {}),
          ...(result.crit ? { outcome: 'crit' } : result.fumble ? { outcome: 'fumble' } : {}),
        });
      });
    },

    damageTargets(targets, parts, source, crit = false) {
      const names: string[] = [];
      for (const t of targets) {
        const target = find(t.id);
        if (!target) continue;
        const hits: Hit[] = [];
        for (const part of parts) {
          const amount = t.share === 'half' ? Math.floor(part.amount / 2) : part.amount;
          // One failed death save for the hit, and none for a PC its first part dropped.
          const mayFailSave = target.hp.current === 0 && !hits.some((h) => h.failedSave);
          const hit = hurt(t.id, amount, part.type, t.caught ?? 1, mayFailSave, crit);
          if (hit) hits.push(hit);
        }
        promptConcentration(t.id, hits);
        const members = target.horde && t.caught && t.caught > 1 ? `, ${t.caught} members` : '';
        names.push(`${target.name}${t.share === 'half' ? ' (halved)' : ''}${members}`);
      }
      if (source && names.length > 0) log('note', `${source} applied to ${names.join(', ')}`);
    },

    applyPendingDamage(pendingId, targets) {
      const pending = get().pendingDamage.find((p) => p.id === pendingId);
      if (!pending) return;
      get().damageTargets(
        targets,
        pending.parts,
        `${pending.sourceName}'s ${pending.featureName}`,
        !!pending.hit?.crit,
      );
      set({ pendingDamage: get().pendingDamage.filter((p) => p.id !== pendingId) });
    },

    dismissPendingDamage(pendingId) {
      set({ pendingDamage: get().pendingDamage.filter((p) => p.id !== pendingId) });
    },

    rollFeature(id, feature, button) {
      const c = find(id);
      if (!c) return;
      const result = rollDice(button.dice);
      log(
        'roll',
        `${c.name} — ${feature.displayName} [${button.label}]: ${result.total} (${facesText(result)})`,
        id,
      );
      useRollLogStore.getState().add({
        kind: 'dice',
        label: `${button.label} (${c.name})`,
        expression: button.dice,
        total: result.total,
        faces: facesText(result),
        actor: c.name,
        source: 'tracker',
        ...(get().encounterId ? { encounterId: get().encounterId! } : {}),
      });
    },

    rollMultiattack(id, feature, mode = 'normal') {
      const c = find(id);
      const record = c?.recordId ? get().records[c.recordId] : undefined;
      if (!c || !record || record.kind !== 'monster') return;
      const all = [...record.data.actions, ...record.data.bonusActions];
      const names = multiattackReferences(
        feature.text,
        all.map((f) => f.displayName),
      );
      if (names.length === 0) {
        log('note', `${c.name} — Multiattack: no attack names recognised in the text`, id);
        return;
      }
      for (const name of names) {
        const f = all.find((x) => x.displayName === name);
        if (!f) continue;
        for (const a of f.attacks) get().rollAttackFor(id, f, a, mode);
      }
    },

    callSave(id, feature, save) {
      const s = get().state;
      const source = find(id);
      if (!s || !source) return;
      const creatures: SaveCallView['creatures'] = [];
      const pcs: SaveCallView['pcs'] = [];
      for (const c of s.combatants) {
        if (c.id === id || c.isLair || c.dead) continue;
        if (c.ref.kind === 'pc') {
          pcs.push({ id: c.id, name: c.name, bonus: c.saves[save.ability] ?? 0 });
        } else {
          const bonus = c.saves[save.ability] ?? 0;
          const d20 = rollD20(bonus);
          creatures.push({
            id: c.id,
            name: c.name,
            total: d20.total,
            natural: d20.natural,
            success: d20.total >= save.dc,
          });
        }
      }
      set({
        saveCall: {
          id: ulid(),
          sourceId: id,
          sourceName: source.name,
          featureName: feature.displayName,
          ability: save.ability,
          dc: save.dc,
          halfOnSuccess: save.halfOnSuccess ?? false,
          creatures,
          pcs,
        },
      });
      log(
        'save',
        `${source.name} — ${feature.displayName}: DC ${save.dc} ${save.ability.toUpperCase()} save called${creatures.length ? `; creatures: ${creatures.map((x) => `${x.name} ${x.total}${x.success ? ' ✓' : ' ✗'}`).join(', ')}` : ''}`,
        id,
      );
    },

    applySaveDamage(amount, type, targets) {
      const call = get().saveCall;
      if (!call) return;
      // No damage to place: the call is done all the same.
      if (amount <= 0) return void set({ saveCall: null });
      get().damageTargets(
        targets,
        [{ amount, ...(type ? { type } : {}) }],
        `${call.sourceName}'s ${call.featureName}`,
      );
      set({ saveCall: null });
    },

    clearSaveCall() {
      set({ saveCall: null });
    },

    async end() {
      const { encounterId } = get();
      if (!encounterId || !get().state) return null;
      let state: CombatState;
      let result: EncounterResult;
      try {
        // Notes typed a moment ago land before the result, never after it (ADR 0015).
        await flushSave(COMBAT_NOTES_SLOT);
        // The final state goes down first: finishing carries HP from it to PC cards and NPCs. A
        // change made while it was written is in it too.
        const written = await writeLatest(encounterId);
        if (!written.state) return null;
        state = written.state;
        result = {
          endedAt: nowIso(),
          rounds: state.round,
          // From the encounter as it stands, so enemies added during the fight count too.
          xpEarned: enemyXpOf(currentEncounter()),
          casualties: state.combatants
            .filter((c) => c.ref.kind === 'pc' && c.dead)
            .map((c) => c.name),
          log: state.log,
        };
        await window.trifold.encounters.finish(encounterId, result);
      } catch (err) {
        set({ error: errorMessage(err) });
        return null;
      }
      // A change made while finishing would be saved onto a fight that has ended.
      cancelSave('combat');
      get().leave();
      set({ finished: { encounterId, result } });
      // The session log (ADR 0040) takes the fight; the cards and NPCs it changed are read back,
      // which is how a death in it reaches the log too.
      const pcs = state.combatants.filter((c) => c.ref.kind === 'pc').length;
      void recordFight(encounterId, result, pcs);
      void useCampaignStore.getState().refreshCharacters();
      return result;
    },
  };
});

/**
 * A fight belongs to its campaign: when another one opens, or none, it is left. Every way the
 * open campaign changes writes waiting saves first, so the fight's last change is kept; anything
 * still waiting would be written into the campaign now open, where its encounter is not.
 */
export function leaveCampaignFight(): void {
  if (!useCombatStore.getState().encounterId) return;
  cancelSave('combat');
  useCombatStore.getState().leave();
}

// Only a campaign that was open leaves a fight behind: one opening where none was finds none.
useCampaignStore.subscribe((s, prev) => {
  if (prev.current && s.current?.campaign.id !== prev.current.campaign.id) leaveCampaignFight();
});
