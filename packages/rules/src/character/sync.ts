import type { Ability, Character, DerivedKey, Sheet, SheetStatus } from '@trifold/schema';
import {
  fieldValue,
  NUMBER_FIELDS,
  SYNC_FIELDS,
  conditionText,
  type SyncField,
  type SyncValues,
} from '../table/sync';
import { tableNumbers } from './derive';
import { sheetConditions, sheetHp } from './play';

/**
 * A Library character's side of keeping its sheet and its PC card in step (ADR 0093): the values
 * it shows, and taking the card's values onto it. Pure: the player's Trifold saves what comes
 * back.
 */

type Syncable = Pick<Character, 'kind' | 'name' | 'numbers' | 'sheet' | 'sheetUrl'>;

/** The values a character shows a card: its table numbers, name, sheet link, HP and conditions. */
export function sheetSyncValues(character: Syncable): SyncValues {
  const numbers = tableNumbers(character);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  const hp = sheet ? sheetHp(sheet, numbers.maxHp) : { current: numbers.maxHp, temp: 0 };
  return {
    name: character.name,
    numbers,
    ...(character.sheetUrl ? { sheetUrl: character.sheetUrl } : {}),
    status: {
      currentHp: hp.current,
      tempHp: hp.temp,
      conditions: (sheet ? sheetConditions(sheet) : []).map((c) => ({
        name: c.name,
        ...(c.level ? { level: c.level } : {}),
      })),
    },
  };
}

/** The values a character keeps in step: an External character has no HP or conditions. */
export function syncFieldsFor(character: Pick<Character, 'kind' | 'sheet'>): readonly SyncField[] {
  return character.kind === 'trifold' && character.sheet ? SYNC_FIELDS : NUMBER_FIELDS;
}

/** The sheet's number a card value sets by hand, for a worked-out sheet. */
const OVERRIDE: Partial<Record<SyncField, DerivedKey>> = {
  maxHp: 'maxHp',
  ac: 'ac',
  initiativeBonus: 'initiative',
  speed: 'speed',
  'passives.perception': 'passivePerception',
  'passives.insight': 'passiveInsight',
  'passives.investigation': 'passiveInvestigation',
  spellSaveDc: 'spellSaveDc',
  'save.str': 'save.str',
  'save.dex': 'save.dex',
  'save.con': 'save.con',
  'save.int': 'save.int',
  'save.wis': 'save.wis',
  'save.cha': 'save.cha',
};

/** What taking card values changes on a character, and what it could not take. */
export interface TakenCardValues {
  patch: Partial<Pick<Character, 'name' | 'sheetUrl' | 'numbers' | 'sheet'>>;
  /** Values the character has no place for: a worked-out sheet's class line and level. */
  untaken: SyncField[];
}

/**
 * The card's values for `fields` taken onto the character (ADR 0093). An External character takes
 * its numbers as they are. A Trifold sheet works its numbers out, so a card's number is set there
 * by hand, as the sheet's own override, and dropped again when the sheet works out the same; its
 * class line and level come from its classes, so they are left for the player to level up to.
 * HP, temporary HP and conditions go into the sheet's status, which then follows the table again.
 */
export function takeCardValues(
  character: Syncable,
  card: SyncValues,
  fields: readonly SyncField[],
): TakenCardValues {
  const patch: TakenCardValues['patch'] = {};
  const untaken: SyncField[] = [];
  const want = (f: SyncField) => fieldValue(card, f);
  if (fields.includes('name')) patch.name = card.name;
  if (fields.includes('sheetUrl')) {
    if (card.sheetUrl) patch.sheetUrl = card.sheetUrl;
    else untaken.push('sheetUrl');
  }
  const numberFields = fields.filter(
    (f) => f !== 'name' && f !== 'sheetUrl' && NUMBER_FIELDS.includes(f),
  );
  const statusFields = fields.filter((f) => !NUMBER_FIELDS.includes(f));
  if (character.kind !== 'trifold' || !character.sheet) {
    if (numberFields.length) patch.numbers = takeNumbers(character.numbers, card, numberFields);
    untaken.push(...statusFields);
    return { patch, untaken };
  }
  let sheet: Sheet = character.sheet;
  if (numberFields.length) {
    const overrides = { ...sheet.overrides };
    for (const f of numberFields) {
      const key = OVERRIDE[f];
      if (!key) {
        untaken.push(f);
        continue;
      }
      // Worked out without a hand-set number first: a card that agrees needs none.
      delete overrides[key];
      const worked = fieldValue(
        sheetSyncValues({ ...character, sheet: { ...sheet, overrides } }),
        f,
      );
      if (worked === want(f)) continue;
      const value = cardNumber(card, f);
      if (value === undefined) untaken.push(f);
      else overrides[key] = value;
    }
    sheet = { ...sheet, overrides };
  }
  if (statusFields.length)
    sheet = takeStatus(sheet, card, statusFields, tableNumbers({ ...character, sheet }).maxHp);
  if (sheet !== character.sheet) patch.sheet = sheet;
  return { patch, untaken };
}

/** A card number for a field, as the sheet's override would hold it. */
function cardNumber(card: SyncValues, f: SyncField): number | undefined {
  const n = card.numbers;
  if (f.startsWith('save.')) return n.saves[f.slice(5) as Ability];
  switch (f) {
    case 'maxHp':
      return n.maxHp;
    case 'ac':
      return n.ac;
    case 'initiativeBonus':
      return n.initiativeBonus;
    case 'speed':
      return n.speed;
    case 'passives.perception':
      return n.passives.perception;
    case 'passives.insight':
      return n.passives.insight;
    case 'passives.investigation':
      return n.passives.investigation;
    case 'spellSaveDc':
      return n.spellSaveDc;
    default:
      return undefined;
  }
}

/** An External character's numbers with the card's for `fields`. */
function takeNumbers(
  numbers: Character['numbers'],
  card: SyncValues,
  fields: readonly SyncField[],
): Character['numbers'] {
  const next = { ...numbers, passives: { ...numbers.passives }, saves: { ...numbers.saves } };
  const n = card.numbers;
  for (const f of fields) {
    if (f.startsWith('save.')) {
      const a = f.slice(5) as Ability;
      if (n.saves[a] === undefined) delete next.saves[a];
      else next.saves[a] = n.saves[a];
    } else if (f === 'classText') next.classText = n.classText;
    else if (f === 'level') next.level = n.level;
    else if (f === 'maxHp') next.maxHp = n.maxHp;
    else if (f === 'ac') next.ac = n.ac;
    else if (f === 'initiativeBonus') next.initiativeBonus = n.initiativeBonus;
    else if (f === 'speed') next.speed = n.speed;
    else if (f === 'passives.perception') next.passives.perception = n.passives.perception;
    else if (f === 'passives.insight') next.passives.insight = n.passives.insight;
    else if (f === 'passives.investigation') next.passives.investigation = n.passives.investigation;
    else if (f === 'spellSaveDc') {
      if (n.spellSaveDc === undefined) delete next.spellSaveDc;
      else next.spellSaveDc = n.spellSaveDc;
    }
  }
  return next;
}

/**
 * The sheet's status with the card's HP, temporary HP or conditions: no longer changed away,
 * since it is the table's now (ADR 0090). A condition the sheet already has keeps its id; death
 * saves stay only at 0 HP.
 */
function takeStatus(
  sheet: Sheet,
  card: SyncValues,
  fields: readonly SyncField[],
  maxHp: number,
): Sheet {
  const { changedAway: _away, ...rest } = sheet.status ?? {};
  const next: SheetStatus = { ...rest };
  const s = card.status;
  if (fields.includes('currentHp')) {
    if (s.currentHp < maxHp) next.currentHp = s.currentHp;
    else delete next.currentHp;
  }
  if (fields.includes('tempHp')) {
    if (s.tempHp > 0) next.tempHp = s.tempHp;
    else delete next.tempHp;
  }
  if (fields.includes('conditions')) {
    const kept = new Map(sheetConditions(sheet).map((c) => [conditionText(c), c]));
    const used = new Set<string>();
    const conditions = s.conditions.map((c) => {
      const had = kept.get(conditionText(c));
      let id = had?.id ?? `t-${c.name}`.slice(0, 36);
      for (let i = 2; used.has(id); i++) id = `t-${c.name}-${i}`.slice(0, 40);
      used.add(id);
      return { id, name: c.name, ...(c.level ? { level: c.level } : {}) };
    });
    if (conditions.length) next.conditions = conditions;
    else delete next.conditions;
  }
  if ((next.currentHp ?? 1) !== 0) delete next.deathSaves;
  const { status: _old, ...without } = sheet;
  return Object.keys(next).length ? { ...without, status: next } : (without as Sheet);
}
