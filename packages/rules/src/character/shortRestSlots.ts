import type { CharacterEdition, Sheet } from '@trifold/schema';
import { findClass, findSubclass, type ClassDefinitions } from './definitions';
import { castsOutsideMulticlassRules, multiclassSlotParts, type ClassAtLevel } from './multiclass';
import { withPactUsed } from './resources';

/**
 * What a short rest gives back (`slotsOnShortRest`, `pactSlots`), worked out from the sheet's
 * classes the way Level up does it (ADR 0085, Pact Magic beside another caster), for a sheet
 * whose classes or slots came from somewhere else: a PDF read in, Update from PDF, or the
 * classes and slots edited by hand.
 *
 * - **Only Pact Magic casts:** every slot comes back (`slotsOnShortRest`), no `pactSlots`.
 * - **Pact Magic beside another caster:** only the Pact Magic slots come back (`pactSlots`), no
 *   more of them than the sheet has at that level; none when they cannot be told apart.
 * - **No Pact Magic class:** no `pactSlots`, and the short rest switch stays as the player set it.
 * - **A class Trifold has no definition for, or one that casts outside the multiclass rules:**
 *   the sheet stays as it is, as Level up leaves it.
 */
export function withShortRestSlots(
  sheet: Sheet,
  defs: ClassDefinitions,
  edition: CharacterEdition,
): Sheet {
  const rows = sheet.classes.filter((c) => c.name.trim());
  const { slotsOnShortRest, pactSlots, ...rest } = sheet;
  const keepSwitch = slotsOnShortRest !== undefined ? { slotsOnShortRest } : {};
  if (!rows.length) return { ...rest, ...keepSwitch };
  const classes: ClassAtLevel[] = [];
  for (const row of rows) {
    const cls = findClass(row, defs);
    if (!cls) return sheet;
    const sub = findSubclass(cls, row.subclass.trim(), defs);
    const table = sub?.slots ? (l: number) => sub.slots!(l) : undefined;
    classes.push({ cls, level: row.level, ...(table ? { subclassSlots: table } : {}) });
  }
  const rulesEdition = edition === '2014' ? '2014' : '2024';
  if (classes.length > 1 && castsOutsideMulticlassRules(classes, rulesEdition).length) return sheet;
  if (!classes.some((c) => c.cls.casterType === 'PACT')) return { ...rest, ...keepSwitch };
  const parts = multiclassSlotParts(classes, rulesEdition);
  if (!parts.other) return { ...rest, slotsOnShortRest: true };
  const have = parts.pact ? (sheet.slots[parts.pact.level - 1] ?? 0) : 0;
  const count = parts.pact ? Math.min(parts.pact.count, have) : 0;
  return count > 0
    ? { ...rest, pactSlots: withPactUsed(pactSlots, { level: parts.pact!.level, count }) }
    : rest;
}

/** Whether a change to the sheet can change what a short rest gives back. */
export function changesShortRestSlots(patch: Partial<Sheet>): boolean {
  return 'classes' in patch || 'slots' in patch;
}
