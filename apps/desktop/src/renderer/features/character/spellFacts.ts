import { spellFactsOf, type SpellFacts } from '@trifold/rules';
import type { CharacterEdition, SheetRef, SheetSpell } from '@trifold/schema';
import { recordFacts, useFactsById } from './recordFacts';

/**
 * What a spell row shows and casting needs from a linked spell's compendium record
 * (docs/CHARACTER-SHEET.md, items 14 and 15), as `spellFactsOf` reads it. Read once per record
 * and kept until the compendium changes (`recordFacts`); a record that is gone gives none, and
 * the row shows only what the sheet has.
 */
const cached = recordFacts(
  'spell',
  (ref) => ref.key,
  (record): SpellFacts => spellFactsOf(record.data),
);

export function spellFacts(ref: SheetRef, edition?: CharacterEdition): Promise<SpellFacts | null> {
  return cached.read(ref, edition);
}

/** Forgets what was read, for tests. */
export function clearSpellFacts(): void {
  cached.clear();
}

/** The facts for each linked spell on the sheet, by spell id, as they are read. */
export function useSpellFacts(
  spells: readonly SheetSpell[],
  edition?: CharacterEdition,
): ReadonlyMap<string, SpellFacts> {
  return useFactsById(
    spells.filter((s) => s.ref),
    spellFacts,
    true,
    edition,
  );
}
