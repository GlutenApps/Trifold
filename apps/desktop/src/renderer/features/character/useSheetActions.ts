import { useConcentrationCalls } from '../../stores/concentrationCallStore';
import { useEffect, useRef, useState } from 'react';
import {
  castSpell,
  endConcentration,
  holdItem,
  itemFromAdded,
  itemPlace,
  renameDropsLink,
  rollSheetDeathSave,
  setPoolUsed,
  slotsAt,
  spellFromAdded,
  type HpResult,
  type RollMode,
  type SheetHpChange,
} from '@trifold/rules';
import { ulid } from 'ulid';
import type { CharacterEdition, Sheet, SheetItem } from '@trifold/schema';
import { withoutUndo, type SheetEvent } from './Resources';
import { hpText } from '../campaign/HpBetweenFights';
import { rollFromSheet, type SheetRollOptions } from './sheetRolls';
import { toggleItem, useAttunementNeeded } from './itemFacts';
import type { Added } from './SheetEdit';
import { spellFacts, useSpellFacts } from './spellFacts';

/** Rolling from the sheet (ADR 0075): who rolls, and at the table, whose initiative it is. */
export type SheetRolls = Pick<
  SheetRollOptions,
  'actor' | 'actorId' | 'initiative' | 'onInitiative' | 'private' | 'as'
>;

/** Resources to track at the table (ADR 0074): saves the sheet, and sends a hit die's healing. */
export interface SheetResources {
  onChange(sheet: Sheet): void;
  onHeal?(amount: number): void;
}

/** What the sheet view's sections share: its state across tabs and every action on the sheet. */
export type SheetActions = ReturnType<typeof useSheetActions>;

/**
 * The sheet view's state and actions (SheetView, ADR 0069). Every handler reads the latest sheet
 * (`latest`), never the one the render drew, so two quick changes do not overwrite each other.
 */
export function useSheetActions({
  sheet,
  characterId,
  edition,
  maxHp,
  resources,
  rolls,
}: {
  sheet: Sheet | undefined;
  /** The character, for what its table left for it (concentration, ADR 0083). */
  characterId?: string;
  /** The character's edition, for the records its rows read (`recordForEdition`). */
  edition?: CharacterEdition;
  /** The table's max HP, for a death save and an HP change away from a table. */
  maxHp: number;
  resources: SheetResources | undefined;
  rolls: SheetRolls | undefined;
}) {
  const [mode, setMode] = useState<RollMode>('normal');
  const [problem, setProblem] = useState<string | null>(null);
  const [event, setEvent] = useState<(SheetEvent & { at: number }) | null>(null);
  // Prepared spells only, at first: what a player looks for in play.
  const [prepOnly, setPrepOnly] = useState(true);
  // Damage while concentrating, away from a table (ADR 0090): the save's DC until it is rolled.
  const [awayDc, setAwayDc] = useState<number | null>(null);
  // At a table (ADR 0083) the connection leaves it, and the spell 0 HP ended.
  const tableCall = useConcentrationCalls((s) => (characterId ? s.calls[characterId] : undefined));
  // The DC is for the concentration there was; ending it or starting another drops it.
  const concName = sheet?.concentrating?.name;
  const tableDc = tableCall?.dc !== undefined && tableCall.for === concName ? tableCall.dc : null;
  const concDc = awayDc ?? tableDc;
  const setConcDc = (dc: number | null) => {
    setAwayDc(dc);
    if (dc === null && characterId) useConcentrationCalls.getState().clear(characterId);
  };

  const roll = rolls
    ? (
        label: string,
        expression: string,
        initiative = false,
        extra?: Partial<SheetRollOptions>,
      ) => {
        setProblem(
          rollFromSheet(label, expression, {
            actor: rolls.actor,
            ...(rolls.actorId ? { actorId: rolls.actorId } : {}),
            mode,
            ...(initiative && rolls.initiative ? { initiative: rolls.initiative } : {}),
            ...(initiative && rolls.onInitiative ? { onInitiative: rolls.onInitiative } : {}),
            ...(rolls.private ? { private: true } : {}),
            ...(rolls.as ? { as: rolls.as } : {}),
            ...extra,
          }),
        );
        // Advantage or disadvantage is for one roll, then back to normal.
        setMode('normal');
      }
    : null;
  // Every change to the sheet but Undo's own goes through here: the event on show can no longer
  // be undone, since its undo is the whole sheet as it was and would take this change with it.
  // A cast, an add or a rest says its own event straight after, with its own undo.
  const save =
    sheet && resources
      ? (next: Sheet) => {
          setEvent((e) => e && withoutUndo(e));
          resources.onChange(next);
        }
      : null;
  const keep =
    save &&
    ((id: string, on: boolean) => {
      const now = latestSheet();
      if (!now) return;
      const kept = (now.kept ?? []).filter((k) => k !== id);
      save({ ...now, kept: on ? [...kept, id] : kept });
    });
  const say = (e: SheetEvent) => setEvent({ ...e, at: Date.now() });
  // An equip or attune reads the item's record first (toggleItem), then saves the latest sheet.
  const latest = useRef(sheet);
  latest.current = sheet;
  function latestSheet() {
    return latest.current;
  }
  // Playing from the Library (ADR 0090): an HP change says what it did, with Undo, and damage
  // while concentrating puts the save's DC beside Con save until it is rolled.
  const awayHp = (result: HpResult, change: SheetHpChange, amount: number) => {
    const before = latest.current;
    if (!save || !before) return;
    save(result.sheet);
    setConcDc(result.concentrationDc ?? null);
    const words = { damage: 'Damage', heal: 'Healing', temp: 'Temporary HP', set: 'HP set' };
    say({
      label: words[change],
      total: amount,
      detail: `${hpText(result.hp)}${
        result.concentrationEnded
          ? `; concentration on ${result.concentrationEnded} ended`
          : result.concentrationDc !== undefined
            ? `; Constitution save DC ${result.concentrationDc} to keep concentrating`
            : ''
      }`,
      undo: before,
    });
  };
  const deathSave =
    roll && save
      ? () =>
          roll('Death save', '1d20', false, {
            onRolled: (r) => {
              const now = latest.current;
              if (!now) return;
              const natural = r.dice[0]?.kept[0] ?? r.total;
              const out = rollSheetDeathSave(now, maxHp, natural);
              save(out.sheet);
              say({ label: 'Death save', total: natural, detail: out.said, undo: now });
            },
          })
      : null;
  /** The readout's Undo: the sheet as it was before the event on show. */
  const undo =
    resources && event?.undo
      ? () => {
          resources.onChange(event.undo!);
          setEvent(null);
        }
      : null;
  // Another character, or another concentration, drops the readout's event and the DC. A DC the
  // table left is kept for the sheet still concentrating on its spell, so it shows when the sheet
  // is drawn after damage landed elsewhere (in Edit, or on another PC's tab).
  useEffect(() => {
    setEvent(null);
  }, [characterId]);
  useEffect(() => {
    setAwayDc(null);
    if (!characterId) return;
    const call = useConcentrationCalls.getState().calls[characterId];
    if (call && !call.ended && call.for !== concName)
      useConcentrationCalls.getState().clear(characterId);
  }, [concName, characterId]);
  // Concentration the table's damage ended at 0 HP: said once, in the readout.
  const endedAt = tableCall?.ended ? tableCall.at : undefined;
  useEffect(() => {
    if (!endedAt || !characterId) return;
    const ended = useConcentrationCalls.getState().calls[characterId]?.ended;
    useConcentrationCalls.getState().clear(characterId);
    if (ended) say({ label: 'Concentration', detail: `${ended} ended at 0 HP` });
  }, [endedAt, characterId]);
  const endConc = () => {
    const now = latest.current;
    if (!now?.concentrating || !save) return;
    save(endConcentration(now));
    say({
      label: now.concentrating.name,
      detail: 'concentration ended',
      undo: now,
    });
  };
  const needAttune = useAttunementNeeded(sheet?.equipment ?? [], edition);
  const toggle = (id: string, field: 'equipped' | 'attuned') =>
    save && void toggleItem(() => latest.current, save, id, field, edition);
  /** The add search open in a tab, and the item being changed in place. */
  const [adding, setAdding] = useState<'spell' | 'item' | null>(null);
  // The item being changed keeps the place it had when its editor opened, so typing a new
  // place does not move the row (and its editor) away mid-word; it moves on Done.
  const [editing, setEditing] = useState<{ id: string; place: string } | null>(null);
  const editingItem = editing?.id ?? null;
  const setEditingItem = (id: string | null) => {
    const item = id ? latest.current?.equipment.find((i) => i.id === id) : undefined;
    setEditing(item ? holdItem(item) : null);
  };
  const placeOf = (i: SheetItem) => itemPlace(i, editing);
  const addSpell = (added: Added) => {
    const now = latest.current;
    if (!now || !save) return;
    const spell = spellFromAdded(ulid(), added);
    save({ ...now, spells: [...now.spells, spell] });
    say({ label: spell.name, detail: 'added to your spells', undo: now });
  };
  const addItem = (added: Added) => {
    const now = latest.current;
    if (!now || !save) return;
    const item = itemFromAdded(ulid(), added);
    save({ ...now, equipment: [...now.equipment, item] });
    say({ label: item.name, detail: 'added to your equipment', undo: now });
  };
  // The item whose rename dropped its link, what it was linked to, and the readout's event for it.
  const [unlinked, setUnlinked] = useState<{ id: string; was: string; at: number } | null>(null);
  /**
   * Changes an item; a new name drops a link to a record with another name, and what it knew.
   * The item's panel and the readout then say so, and the readout's Undo puts the name and the
   * link back. That Undo stays while only this item is changed further (the rest of the name
   * typed), and takes those changes back with it.
   */
  const patchItem = (id: string, patch: Partial<SheetItem>) => {
    const now = latest.current;
    const item = now?.equipment.find((i) => i.id === id);
    if (!now || !item || !save || !resources) return;
    const next = { ...item, ...patch };
    const was =
      patch.name !== undefined && renameDropsLink(item, patch.name) ? item.ref?.name : undefined;
    if (was !== undefined) {
      delete next.ref;
      delete next.armor;
      delete next.attunement;
    }
    const changed = { ...now, equipment: now.equipment.map((i) => (i.id === id ? next : i)) };
    if (was !== undefined) {
      save(changed);
      const at = Date.now();
      setEvent({
        label: item.name || 'Item',
        detail: `renamed, so no longer linked to ${was}: it won’t read from the compendium, set AC or need attunement`,
        undo: now,
        at,
      });
      setUnlinked({ id, was, at });
    } else if (unlinked?.id === id && event?.at === unlinked.at && event.undo) {
      resources.onChange(changed);
    } else {
      save(changed);
    }
  };
  const removeFrom = (list: 'spells' | 'equipment', id: string, name: string) => {
    const now = latest.current;
    if (!now || !save) return;
    if (list === 'spells') save({ ...now, spells: now.spells.filter((x) => x.id !== id) });
    else save({ ...now, equipment: now.equipment.filter((x) => x.id !== id) });
    if (editingItem === id) setEditingItem(null);
    say({ label: name, detail: 'removed from the sheet', undo: now });
  };
  const togglePrepared = (id: string) => {
    const now = latest.current;
    if (!now || !save) return;
    save({
      ...now,
      spells: now.spells.map((x) => (x.id === id ? { ...x, prepared: !x.prepared } : x)),
    });
  };
  /** Marks a level's slots used, from its pips: the Pact Magic pool's or the rest. */
  const setSlots = (level: number, used: number, pool: 'pact' | 'other' = 'other') => {
    const now = latest.current;
    if (!now || !save) return;
    save(setPoolUsed(now, level, pool, used));
  };
  /** Marks a feature's uses, from its pips. */
  const setFeatureUsed = (id: string, used: number) => {
    const now = latest.current;
    if (!now || !save) return;
    save({
      ...now,
      features: now.features.map((x) =>
        x.id === id && x.uses ? { ...x, uses: { ...x.uses, used } } : x,
      ),
    });
  };
  /** Marks an item's charges, from its pips. */
  const setItemUsed = (id: string, used: number) => {
    const now = latest.current;
    if (!now || !save) return;
    save({
      ...now,
      equipment: now.equipment.map((x) =>
        x.id === id && x.uses ? { ...x, uses: { ...x.uses, used } } : x,
      ),
    });
  };
  const facts = useSpellFacts(sheet?.spells ?? [], edition);
  /**
   * Casts a spell with a slot of `slotLevel` (0 for a cantrip): the slot is spent, and a
   * concentration spell becomes what the character concentrates on, ending the one before
   * (docs/CHARACTER-SHEET.md, items 13 and 14). The readout says what happened, with Undo.
   */
  const cast = async (spell: Sheet['spells'][number], slotLevel: number) => {
    const known = spell.ref ? await spellFacts(spell.ref, edition) : null;
    const now = latest.current;
    if (!now || !save) return;
    const out = castSpell(now, spell, slotLevel, !!known?.concentration);
    if (!out) return;
    const name = spell.name || 'Spell';
    const changed = out.sheet !== now;
    if (changed) save(out.sheet);
    const left = slotLevel > 0 ? slotsAt(out.sheet, slotLevel).left : 0;
    const what =
      slotLevel === 0
        ? 'cast, a cantrip uses no slot'
        : `cast with a level ${slotLevel} slot${slotLevel > spell.level ? ' (upcast)' : ''}, ${left} left`;
    const held = known?.concentration
      ? out.ended
        ? `; concentrating now, ${out.ended} ends`
        : '; concentrating now'
      : '';
    say({ label: name, detail: `${what}${held}`, ...(changed ? { undo: now } : {}) });
  };

  return {
    mode,
    setMode,
    problem,
    setProblem,
    event,
    undo,
    prepOnly,
    setPrepOnly,
    concDc,
    setConcDc,
    roll,
    save,
    keep,
    say,
    /** The latest sheet, for a change made after the render (`latest.current`). */
    latest: latestSheet,
    awayHp,
    deathSave,
    endConc,
    needAttune,
    toggle,
    adding,
    setAdding,
    editingItem,
    setEditingItem,
    placeOf,
    editing,
    unlinked,
    addSpell,
    addItem,
    patchItem,
    removeFrom,
    togglePrepared,
    setSlots,
    setFeatureUsed,
    setItemUsed,
    facts,
    cast,
  };
}
