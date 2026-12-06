import { spellUpcasts } from '@trifold/rules';
import type { Roll, SheetRef, SheetSpell } from '@trifold/schema';
import { recordFacts, useFactsById } from './recordFacts';

/**
 * What a spell row shows and casting needs from a linked spell's compendium record
 * (docs/CHARACTER-SHEET.md, items 14 and 15): whether it needs concentration or can be a ritual,
 * its casting time and range. Read once per record and kept for the session; a record that is
 * gone gives none, and the row shows only what the sheet has.
 */
export interface SpellFacts {
  concentration: boolean;
  ritual: boolean;
  /** The casting time, short: "Action", "Reaction", "1 minute". */
  time: string;
  /** What a reaction answers ("which you take when…"), shown in the row's tooltip. */
  when?: string;
  range: string;
  /** Its rolls by level, as the record has them; the sheet picks the ones it can cast. */
  rolls: Roll[];
  /** Whether a higher slot does more (`spellUpcasts`): Cast at shows only one line when not. */
  upcasts: boolean;
}

/**
 * A casting time as a row shows it. The two SRDs write the same time three ways ("1 action",
 * "Action", "Bonus-action"); the row reads "Action", "Bonus action" or "Reaction". A reaction's
 * trigger, after the first comma, is too long for a row and goes to `when`.
 */
export function castingTime(raw: string): { time: string; when?: string } {
  const text = raw.trim().replace(/(\w)-(\w)/g, '$1 $2');
  const comma = text.indexOf(',');
  const head = (comma >= 0 ? text.slice(0, comma) : text).trim();
  const rest = comma >= 0 ? text.slice(comma + 1).trim() : '';
  const kind = /^(?:1\s+)?(action|bonus action|reaction)$/i.exec(head)?.[1];
  const time = kind ? kind[0]!.toUpperCase() + kind.slice(1).toLowerCase() : head;
  return rest ? { time, when: rest } : { time };
}

const cached = recordFacts(
  'spell',
  (ref) => ref.key,
  (record): SpellFacts => {
    const d = record.data;
    return {
      concentration: /^\s*concentration/i.test(d.duration),
      ritual: d.ritual,
      ...castingTime(d.time),
      range: d.range.trim(),
      rolls: d.rolls,
      upcasts: spellUpcasts(d),
    };
  },
);

export function spellFacts(ref: SheetRef): Promise<SpellFacts | null> {
  return cached.read(ref);
}

/** Forgets what was read, for tests. */
export function clearSpellFacts(): void {
  cached.clear();
}

/** The facts for each linked spell on the sheet, by spell id, as they are read. */
export function useSpellFacts(spells: readonly SheetSpell[]): ReadonlyMap<string, SpellFacts> {
  return useFactsById(
    spells.filter((s) => s.ref),
    spellFacts,
    true,
  );
}
