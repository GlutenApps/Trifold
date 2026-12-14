import type {
  Ability,
  ItemArmor,
  ItemRecord,
  Sheet,
  SheetAttack,
  SheetItem,
} from '@trifold/schema';
import { signed } from '../numbers';
import { capitalize } from '../text';
import { splitOutsideBrackets } from './brackets';
import { scoreModifier } from './derive';
import { newRowId, type NewRowId } from './rowId';
import { own } from '../own';

/**
 * Starting equipment for the guided builder (docs/BUILDER.md): an option's text read into items
 * and gold, and the SRD's item records turned into the sheet's equipment, its armour and its
 * attacks. Pure: the item records are handed in.
 */

export interface EquipmentLine {
  name: string;
  quantity: number;
}

/**
 * How a book writes its equipment text. `2024`: a lettered option of items and gold, "A: Chain
 * Mail, 8 Javelins, Dungeoneer's Pack, and 4 GP", counts in digits. `2014`: SRD 5.1 prose,
 * "leather armor, longbow, and 20 arrows" or "a pouch containing 15 gp", counts in digits or
 * words, each name capitalised.
 */
export type EquipmentTextStyle = '2024' | '2014';

/** The style a piece of equipment text is written in: a lettered option is 2024's. */
export function equipmentTextStyle(text: string): EquipmentTextStyle {
  return /^[A-Z]:\s/.test(text) ? '2024' : '2014';
}

const NUMBER: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  twenty: 20,
};

/** Each style's parts, gold and lines (see `EquipmentTextStyle`). */
const STYLES: Readonly<
  Record<
    EquipmentTextStyle,
    {
      /** The text as its parts: "Book (prayers), Robe" → two. */
      parts(text: string): string[];
      /** The gold a part is, or null for an item. */
      gold(part: string): number | null;
      line(part: string): EquipmentLine;
    }
  >
> = {
  '2024': {
    // Commas that are not inside brackets; the option's letter first taken off.
    parts: (text) =>
      splitOutsideBrackets(text.replace(/^[A-Z]:\s*/, ''))
        .map((s) => s.trim().replace(/^and\s+/i, ''))
        .filter(Boolean),
    gold: (part) => {
      const gold = /^(\d+)\s*GP$/i.exec(part);
      return gold ? Number(gold[1]) : null;
    },
    line: (part) => {
      const counted = /^(\d+)\s+(.+)$/.exec(part);
      return counted
        ? { name: counted[2]!.trim(), quantity: Number(counted[1]) }
        : { name: part, quantity: 1 };
    },
  },
  '2014': {
    // Commas and "and" outside brackets: "leather armor, longbow, and 20 arrows" → 3.
    parts: (text) =>
      splitOutsideBrackets(text)
        .flatMap((p) => p.split(/\s+and\s+(?![^(]*\))/i))
        .map((p) => p.trim().replace(/^and\s+/i, ''))
        .filter(Boolean),
    // "a pouch containing 15 gp".
    gold: (part) => {
      const gold = /(\d+)\s*gp\b/i.exec(part);
      return gold && /pouch|purse|gp$/i.test(part) ? Number(gold[1]) : null;
    },
    // "two handaxes" → 2 handaxes; "20 arrows" → 20; "a dungeoneer's pack" → 1.
    line: (part) => {
      const m = /^(\d+|a|an|one|two|three|four|five|ten|twenty)\s+(.+)$/i.exec(part.trim());
      if (!m) return { name: capitalize(part.trim()), quantity: 1 };
      const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : (own(NUMBER, m[1]!.toLowerCase()) ?? 1);
      return { name: capitalize(m[2]!.trim()), quantity: n };
    },
  },
};

/**
 * A piece of equipment text's items and gold, read the way its book writes it: "A: Chain Mail,
 * 8 Javelins, Dungeoneer's Pack, and 4 GP" (2024) → three items (8 Javelins) and 4 gold; "B: 75
 * GP" → no items and 75 gold; "5 sticks of incense, vestments, and a pouch containing 15 gp"
 * (2014) → two items and 15 gold.
 */
export function readEquipmentText(
  text: string,
  style: EquipmentTextStyle,
): { items: EquipmentLine[]; gp: number } {
  const { parts, gold, line } = STYLES[style];
  const items: EquipmentLine[] = [];
  let gp = 0;
  for (const part of parts(text)) {
    const coins = gold(part);
    if (coins !== null) gp += coins;
    else items.push(line(part));
  }
  return { items, gp };
}

/** An item record by name: as written, then without a plural ending ("8 Javelins" → Javelin). */
export function findItem(
  name: string,
  byName: ReadonlyMap<string, ItemRecord>,
): ItemRecord | undefined {
  const key = name.trim().toLowerCase();
  return (
    byName.get(key) ??
    byName.get(key.replace(/es$/, '')) ??
    byName.get(key.replace(/s$/, '')) ??
    byName.get(key.replace(/\s*\(.*\)$/, ''))
  );
}

const DAMAGE_TYPE: Readonly<Record<string, string>> = {
  S: 'slashing',
  P: 'piercing',
  B: 'bludgeoning',
};

/**
 * What an item adds to AC when worn, from its compendium record (docs/CHARACTER-SHEET.md, item
 * 1): body armour by its type (light, medium, heavy) and base AC, or a shield and what it adds
 * (2 unless the record says otherwise). Undefined for anything else.
 */
export function itemArmor(
  name: string,
  data: Pick<ItemRecord['data'], 'typeCode' | 'ac'>,
): ItemArmor | undefined {
  if (data.typeCode === 'S' || /\bshield\b/i.test(name)) {
    return { kind: 'shield', base: data.ac ?? 2 };
  }
  if (data.ac === undefined) return undefined;
  if (data.typeCode === 'LA') return { kind: 'light', base: data.ac };
  if (data.typeCode === 'MA') return { kind: 'medium', base: data.ac };
  if (data.typeCode === 'HA') return { kind: 'heavy', base: data.ac };
  return undefined;
}

/** A weapon property's name by its code, as the SRD writes it. */
const WEAPON_PROPERTY: Readonly<Record<string, string>> = {
  A: 'Ammunition',
  F: 'Finesse',
  H: 'Heavy',
  L: 'Light',
  LD: 'Loading',
  R: 'Reach',
  S: 'Special',
  T: 'Thrown',
  '2H': 'Two-Handed',
  V: 'Versatile',
};

/**
 * A weapon's properties from its compendium record, as the attack shows them
 * (docs/CHARACTER-SHEET.md, item 12): "Versatile (1d10)", "Thrown (20/60)", "Ammunition
 * (150/600)", in the record's order. Martial (`M`) is a category, not a property, and is left
 * out, as is a code nobody knows.
 */
export function weaponProperties(
  data: Pick<ItemRecord['data'], 'properties' | 'dmg2' | 'range'>,
): string[] {
  const range = /(\d+\s*\/\s*\d+)/.exec(data.range ?? '')?.[1]?.replace(/\s+/g, '');
  return data.properties.flatMap((code) => {
    const name = own(WEAPON_PROPERTY, code.toUpperCase());
    if (!name) return [];
    if (code === 'V' && data.dmg2) return [`${name} (${data.dmg2})`];
    if ((code === 'T' || code === 'A') && range) return [`${name} (${range})`];
    return [name];
  });
}

/**
 * Equipment lines on a sheet: each linked to its SRD item where one matches, the first body
 * armour and a shield setting the sheet's armour and equipped, and each weapon an attack with
 * the ability it uses (Dexterity for ranged, the better of the two for finesse) and its damage.
 */
export function equipmentToSheet(
  lines: readonly EquipmentLine[],
  byName: ReadonlyMap<string, ItemRecord>,
  abilities: Readonly<Record<Ability, number>>,
  newId?: NewRowId,
): { equipment: SheetItem[]; armor: Sheet['armor'] | null; attacks: SheetAttack[] } {
  const equipment: SheetItem[] = [];
  const attacks: SheetAttack[] = [];
  let body: { kind: Sheet['armor']['kind']; base: number } | null = null;
  let shield = false;
  const str = scoreModifier(abilities.str);
  const dex = scoreModifier(abilities.dex);
  for (const line of lines) {
    const item = findItem(line.name, byName);
    const worn = item ? itemArmor(item.displayName, item.data) : undefined;
    // The first body armour and the first shield are worn; any others are carried.
    const wear = !!worn && (worn.kind === 'shield' ? !shield : !body);
    if (wear && worn.kind === 'shield') shield = true;
    else if (wear && worn.kind !== 'shield') body = { kind: worn.kind, base: worn.base };
    equipment.push({
      id: newRowId('item', newId),
      name: item?.displayName ?? line.name,
      quantity: line.quantity,
      ...(item ? { ref: { kind: 'item' as const, key: item.key, name: item.displayName } } : {}),
      ...(worn ? { armor: worn, equipped: wear } : {}),
      ...(item?.data.requiresAttunement ? { attunement: true } : {}),
    });
    if (!item) continue;
    const d = item.data;
    if (d.dmg1 && (d.typeCode === 'M' || d.typeCode === 'R')) {
      const props = d.properties ?? [];
      const ability: Ability =
        d.typeCode === 'R' ? 'dex' : props.includes('F') && dex > str ? 'dex' : 'str';
      const mod = ability === 'dex' ? dex : str;
      attacks.push({
        id: newRowId('attack', newId),
        name: item.displayName,
        ability,
        proficient: true,
        bonus: 0,
        damage:
          `${d.dmg1}${mod ? signed(mod) : ''} ${own(DAMAGE_TYPE, d.dmgType ?? '') ?? ''}`.trim(),
        ref: { kind: 'item', key: item.key, name: item.displayName },
      });
    }
  }
  const armor: Sheet['armor'] | null =
    body || shield
      ? { kind: body?.kind ?? 'none', base: body?.base ?? 11, shield, bonus: 0 }
      : null;
  return { equipment, armor, attacks };
}
