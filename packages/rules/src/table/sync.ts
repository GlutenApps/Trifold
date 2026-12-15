import { ABILITIES, type Ability } from '@trifold/schema';
import { signed } from '../numbers';
import type { SheetOffer, SheetOfferStatus } from './types';

/**
 * A PC's sheet and its card kept in step (ADR 0093). Both sides keep the same values: the ones a
 * card takes from a sheet (ADR 0071) and HP, temporary HP and conditions (ADR 0090). The player's
 * Trifold keeps what each side last showed, `SyncBase`; a value only one side changed since
 * then goes to the other, and one both changed differently is a conflict for the GM to pick.
 */

/** A sheet's or a card's values: an offer with its status always there. */
export type SyncValues = SheetOffer & { status: SheetOfferStatus };

/** What each side last showed, value by value, when the two were last in step. */
export interface SyncBase {
  sheet: SyncValues;
  card: SyncValues;
}

const SAVE_FIELDS = ABILITIES.map((a) => `save.${a}` as const);

/** Every value kept in step, in the order a notice lists them. */
export const SYNC_FIELDS = [
  'name',
  'classText',
  'level',
  'maxHp',
  'ac',
  'initiativeBonus',
  'speed',
  'passives.perception',
  'passives.insight',
  'passives.investigation',
  ...SAVE_FIELDS,
  'spellSaveDc',
  'sheetUrl',
  'currentHp',
  'tempHp',
  'conditions',
] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];

/** What happens to the character in play: followed live at the table, without a notice. */
export const STATUS_FIELDS: readonly SyncField[] = ['currentHp', 'tempHp', 'conditions'];

/** The values a sheet has no place for: an External character keeps no HP or conditions. */
export const NUMBER_FIELDS: readonly SyncField[] = SYNC_FIELDS.filter(
  (f) => !STATUS_FIELDS.includes(f),
);

const isSave = (f: SyncField): f is `save.${Ability}` => f.startsWith('save.');

/** "Poisoned", "Exhaustion 2". */
export const conditionText = (c: { name: string; level?: number | undefined }) =>
  c.level ? `${c.name} ${c.level}` : c.name;

/** One value as text, to compare: the same text is the same value. */
export function fieldValue(v: SyncValues, f: SyncField): string {
  const n = v.numbers;
  if (isSave(f)) return String(n.saves[f.slice(5) as Ability] ?? '');
  switch (f) {
    case 'name':
      return v.name;
    case 'classText':
      return n.classText;
    case 'level':
      return String(n.level);
    case 'maxHp':
      return String(n.maxHp);
    case 'ac':
      return String(n.ac);
    case 'initiativeBonus':
      return String(n.initiativeBonus);
    case 'speed':
      return String(n.speed);
    case 'passives.perception':
      return String(n.passives.perception);
    case 'passives.insight':
      return String(n.passives.insight);
    case 'passives.investigation':
      return String(n.passives.investigation);
    case 'spellSaveDc':
      return String(n.spellSaveDc ?? '');
    case 'sheetUrl':
      return v.sheetUrl ?? '';
    case 'currentHp':
      return String(v.status.currentHp);
    case 'tempHp':
      return String(v.status.tempHp);
    case 'conditions':
      return v.status.conditions.map(conditionText).sort().join(', ');
  }
}

/** A value as a notice shows it: bonuses signed, nothing as a dash. */
export function fieldText(v: SyncValues, f: SyncField): string {
  const raw = fieldValue(v, f);
  if (f === 'conditions') return raw || 'none';
  if (f === 'sheetUrl') return raw ? 'a link' : 'none';
  if (raw === '') return '—';
  if (f === 'initiativeBonus' || isSave(f)) return signed(Number(raw));
  return raw;
}

/** "Level", "Max HP", "STR save". */
export function fieldLabel(f: SyncField): string {
  if (isSave(f)) return `${f.slice(5).toUpperCase()} save`;
  switch (f) {
    case 'name':
      return 'Name';
    case 'classText':
      return 'Class';
    case 'level':
      return 'Level';
    case 'maxHp':
      return 'Max HP';
    case 'ac':
      return 'AC';
    case 'initiativeBonus':
      return 'Initiative';
    case 'speed':
      return 'Speed';
    case 'passives.perception':
      return 'Passive Perception';
    case 'passives.insight':
      return 'Passive Insight';
    case 'passives.investigation':
      return 'Passive Investigation';
    case 'spellSaveDc':
      return 'Spell save DC';
    case 'sheetUrl':
      return 'Sheet link';
    case 'currentHp':
      return 'HP';
    case 'tempHp':
      return 'Temp HP';
    case 'conditions':
      return 'Conditions';
  }
}

/** "Level 4 → 5", one per field that differs; a new sheet link says so. */
export function changeLines(
  from: SyncValues,
  to: SyncValues,
  fields: readonly SyncField[],
): string[] {
  return fields.flatMap((f) => {
    if (fieldValue(from, f) === fieldValue(to, f)) return [];
    if (f === 'sheetUrl') return [to.sheetUrl ? 'A new sheet link' : 'Sheet link removed'];
    return [`${fieldLabel(f)} ${fieldText(from, f)} → ${fieldText(to, f)}`];
  });
}

/** `target` with `fields` taken from `source`. */
export function withFields(
  target: SyncValues,
  source: SyncValues,
  fields: readonly SyncField[],
): SyncValues {
  if (!fields.length) return target;
  const numbers = { ...target.numbers, passives: { ...target.numbers.passives } };
  numbers.saves = { ...target.numbers.saves };
  const status = { ...target.status };
  let name = target.name;
  let sheetUrl = target.sheetUrl;
  const n = source.numbers;
  for (const f of fields) {
    if (isSave(f)) {
      const a = f.slice(5) as Ability;
      if (n.saves[a] === undefined) delete numbers.saves[a];
      else numbers.saves[a] = n.saves[a];
      continue;
    }
    switch (f) {
      case 'name':
        name = source.name;
        break;
      case 'classText':
        numbers.classText = n.classText;
        break;
      case 'level':
        numbers.level = n.level;
        break;
      case 'maxHp':
        numbers.maxHp = n.maxHp;
        break;
      case 'ac':
        numbers.ac = n.ac;
        break;
      case 'initiativeBonus':
        numbers.initiativeBonus = n.initiativeBonus;
        break;
      case 'speed':
        numbers.speed = n.speed;
        break;
      case 'passives.perception':
        numbers.passives.perception = n.passives.perception;
        break;
      case 'passives.insight':
        numbers.passives.insight = n.passives.insight;
        break;
      case 'passives.investigation':
        numbers.passives.investigation = n.passives.investigation;
        break;
      case 'spellSaveDc':
        if (n.spellSaveDc === undefined) delete numbers.spellSaveDc;
        else numbers.spellSaveDc = n.spellSaveDc;
        break;
      case 'sheetUrl':
        sheetUrl = source.sheetUrl;
        break;
      case 'currentHp':
        status.currentHp = source.status.currentHp;
        break;
      case 'tempHp':
        status.tempHp = source.status.tempHp;
        break;
      case 'conditions':
        status.conditions = source.status.conditions.map((c) => ({ ...c }));
        break;
    }
  }
  return { name, numbers, ...(sheetUrl ? { sheetUrl } : {}), status };
}

/**
 * A sheet's changes put on the card as it is now (audit 2026-12-13). Main plans them from its last
 * copy of the card, `seen`, and the GM may have changed the card since: so current HP moves by
 * what the sheet changed, the conditions the sheet added or took off are added or taken off, and
 * any other value is written only where the card still shows what main saw. A change the GM made
 * in between stands.
 */
export function sheetChangesOnto(
  now: SyncValues,
  seen: SyncValues,
  sheet: SyncValues,
  fields: readonly SyncField[],
): SyncValues {
  const plain = fields.filter(
    (f) => f !== 'currentHp' && f !== 'conditions' && fieldValue(now, f) === fieldValue(seen, f),
  );
  const merged = withFields(now, sheet, plain);
  const status = { ...merged.status };
  if (fields.includes('currentHp')) {
    const change = sheet.status.currentHp - seen.status.currentHp;
    status.currentHp = Math.max(0, now.status.currentHp + change);
  }
  if (fields.includes('conditions')) {
    const had = new Set(seen.status.conditions.map(conditionText));
    const wanted = new Set(sheet.status.conditions.map(conditionText));
    const added = sheet.status.conditions.filter((c) => !had.has(conditionText(c)));
    // The sheet's new condition replaces one of the same name (another Exhaustion level).
    const kept = now.status.conditions.filter(
      (c) =>
        (!had.has(conditionText(c)) || wanted.has(conditionText(c))) &&
        !added.some((a) => a.name === c.name && conditionText(a) !== conditionText(c)),
    );
    const keptText = new Set(kept.map(conditionText));
    status.conditions = [
      ...kept.map((c) => ({ ...c })),
      ...added.filter((c) => !keptText.has(conditionText(c))).map((c) => ({ ...c })),
    ];
  }
  return { ...merged, status };
}

/** What a round of keeping in step does, field by field. */
export interface SyncPlan {
  /** Changed on the sheet only: the card takes the sheet's value. */
  toCard: SyncField[];
  /** Changed on the card only: the sheet takes the card's value. */
  toSheet: SyncField[];
  /** Changed on both, to different values: the GM picks. */
  conflicts: SyncField[];
}

/**
 * Which side changed each value since `base` (ADR 0093). Values the two sides show alike need
 * nothing; values that differ with neither changed stay as they are (a card's level a sheet
 * cannot take, kept apart on purpose). `fields` leaves out what a side has no place for.
 */
export function syncPlan(
  base: SyncBase,
  sheet: SyncValues,
  card: SyncValues,
  fields: readonly SyncField[] = SYNC_FIELDS,
): SyncPlan {
  const plan: SyncPlan = { toCard: [], toSheet: [], conflicts: [] };
  for (const f of fields) {
    const s = fieldValue(sheet, f);
    const c = fieldValue(card, f);
    if (s === c) continue;
    const sheetChanged = s !== fieldValue(base.sheet, f);
    const cardChanged = c !== fieldValue(base.card, f);
    if (sheetChanged && cardChanged) plan.conflicts.push(f);
    else if (sheetChanged) plan.toCard.push(f);
    else if (cardChanged) plan.toSheet.push(f);
  }
  return plan;
}

/**
 * The base for a pairing with nothing kept yet: a new link, or one from before ADR 0093. The
 * sheet's numbers, name and link go to the card, as linking offered them (ADR 0071). Its HP and
 * conditions go only when changed away from a table; otherwise the sheet takes the table's
 * (ADR 0090).
 */
export function freshBase(sheet: SyncValues, card: SyncValues, changedAway: boolean): SyncBase {
  const both: SyncValues = { ...card, status: changedAway ? card.status : sheet.status };
  return { sheet: both, card: both };
}

/**
 * The base after a round: each value the two sides now show alike is where they are in step.
 * `acknowledged` are card values the sheet could not take (a class line on a worked-out sheet):
 * noted as seen, so they are not taken again until the card changes them.
 */
export function advanceBase(
  base: SyncBase,
  sheet: SyncValues,
  card: SyncValues,
  acknowledged: readonly SyncField[] = [],
  fields: readonly SyncField[] = SYNC_FIELDS,
): SyncBase {
  const alike = fields.filter((f) => fieldValue(sheet, f) === fieldValue(card, f));
  return {
    sheet: withFields(base.sheet, sheet, alike),
    card: withFields(base.card, card, [...alike, ...acknowledged]),
  };
}

/** Whether two bases keep the same values, so an unchanged one is not saved again. */
export function sameBase(a: SyncBase | null | undefined, b: SyncBase): boolean {
  return (
    !!a &&
    SYNC_FIELDS.every(
      (f) =>
        fieldValue(a.sheet, f) === fieldValue(b.sheet, f) &&
        fieldValue(a.card, f) === fieldValue(b.card, f),
    )
  );
}
