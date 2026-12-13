import { useMemo } from 'react';
import { itemArmor, normalizeKey, weaponProperties } from '@trifold/rules';
import type {
  CharacterEdition,
  ItemArmor,
  Sheet,
  SheetAttack,
  SheetItem,
  SheetRef,
} from '@trifold/schema';
import { recordFacts, useFactsById } from './recordFacts';

/**
 * What a sheet needs to know about a linked item from its compendium record
 * (docs/CHARACTER-SHEET.md, items 1 and 2): what it adds to AC when worn, and whether it needs
 * attunement. Read once per record and kept until the compendium changes (`recordFacts`); a
 * record that is gone gives none.
 */
export interface ItemFacts {
  armor?: ItemArmor;
  attunement: boolean;
  /**
   * A weapon's properties and its 2024 mastery (item 12), for its attack. `name` is the
   * record's, which Weapon Mastery names when the character has mastered it.
   */
  weapon?: { name: string; properties: string[]; mastery?: { name: string; text: string } };
}

const cached = recordFacts(
  'item',
  (ref) => `${ref.kind}:${ref.key}`,
  (record): ItemFacts => {
    const armor = itemArmor(record.displayName, record.data);
    const d = record.data;
    const weapon = d.typeCode === 'M' || d.typeCode === 'R' || !!d.dmg1;
    const mastery = weapon ? d.extra['mastery']?.[0] : undefined;
    return {
      ...(armor ? { armor } : {}),
      attunement: !!d.requiresAttunement,
      ...(weapon
        ? {
            weapon: {
              name: record.displayName,
              properties: weaponProperties(d),
              ...(mastery
                ? { mastery: { name: mastery, text: d.extra['masteryText']?.[0] ?? '' } }
                : {}),
            },
          }
        : {}),
    };
  },
);

export function itemFacts(ref: SheetRef, edition?: CharacterEdition): Promise<ItemFacts | null> {
  return cached.read(ref, edition);
}

/** Forgets what was read, for tests. */
export function clearItemFacts(): void {
  cached.clear();
}

/**
 * Which linked items need attunement, read from their records for those the sheet has not
 * kept it for yet. By item id.
 */
export function useAttunementNeeded(
  items: readonly SheetItem[],
  edition?: CharacterEdition,
): ReadonlySet<string> {
  const facts = useFactsById(
    items.filter((i) => i.ref && i.attunement === undefined),
    itemFacts,
    false,
    edition,
  );
  return useMemo(
    () => new Set([...facts].filter(([, f]) => f.attunement).map(([id]) => id)),
    [facts],
  );
}

/**
 * The weapon of each attack, by attack id, read from its item record (item 12): the item it
 * links to, or for an attack with no link (one from a PDF) the weapon of its name.
 */
export function useAttackWeapons(
  attacks: readonly SheetAttack[],
  edition?: CharacterEdition,
): ReadonlyMap<string, NonNullable<ItemFacts['weapon']>> {
  const rows = attacks.flatMap((a): Array<{ id: string; ref: SheetRef }> => {
    if (a.ref) return a.ref.kind === 'item' ? [{ id: a.id, ref: a.ref }] : [];
    const key = normalizeKey(a.name);
    return key ? [{ id: a.id, ref: { kind: 'item' as const, key, name: a.name } }] : [];
  });
  const facts = useFactsById(rows, itemFacts, true, edition);
  return useMemo(
    () => new Map([...facts].flatMap(([id, f]) => (f.weapon ? [[id, f.weapon] as const] : []))),
    [facts],
  );
}

/**
 * Equips or unequips an item, or attunes or ends it. A linked item's record is read first, so
 * the sheet keeps what it adds to AC and whether it needs attunement; the change is then saved
 * onto the sheet as it is by that time (`get`), not as it was when pressed.
 */
export async function toggleItem(
  get: () => Sheet | undefined,
  save: (sheet: Sheet) => void,
  id: string,
  field: 'equipped' | 'attuned',
  edition?: CharacterEdition,
): Promise<void> {
  const item = get()?.equipment.find((i) => i.id === id);
  if (!item) return;
  const facts =
    item.ref && (item.armor === undefined || item.attunement === undefined)
      ? await itemFacts(item.ref, edition)
      : null;
  const now = get();
  if (!now) return;
  save({
    ...now,
    equipment: now.equipment.map((i) =>
      i.id !== id
        ? i
        : {
            ...i,
            [field]: !i[field],
            ...(facts?.armor && !i.armor ? { armor: facts.armor } : {}),
            ...(facts && i.attunement === undefined ? { attunement: facts.attunement } : {}),
          },
    ),
  });
}
