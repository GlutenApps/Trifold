import { useMemo } from 'react';
import { itemArmor } from '@trifold/rules';
import type { ItemArmor, Sheet, SheetItem, SheetRef } from '@trifold/schema';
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
}

const cached = recordFacts(
  'item',
  (ref) => `${ref.kind}:${ref.key}`,
  (record): ItemFacts => {
    const armor = itemArmor(record.displayName, record.data);
    return {
      ...(armor ? { armor } : {}),
      attunement: !!record.data.requiresAttunement,
    };
  },
);

export function itemFacts(ref: SheetRef): Promise<ItemFacts | null> {
  return cached.read(ref);
}

/** Forgets what was read, for tests. */
export function clearItemFacts(): void {
  cached.clear();
}

/**
 * Which linked items need attunement, read from their records for those the sheet has not
 * kept it for yet. By item id.
 */
export function useAttunementNeeded(items: readonly SheetItem[]): ReadonlySet<string> {
  const facts = useFactsById(
    items.filter((i) => i.ref && i.attunement === undefined),
    itemFacts,
    false,
  );
  return useMemo(
    () => new Set([...facts].filter(([, f]) => f.attunement).map(([id]) => id)),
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
): Promise<void> {
  const item = get()?.equipment.find((i) => i.id === id);
  if (!item) return;
  const facts =
    item.ref && (item.armor === undefined || item.attunement === undefined)
      ? await itemFacts(item.ref)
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
