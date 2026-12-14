import type { CharacterEdition, Sheet } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { characterLevel, scoreModifier } from './derive';
import { own } from '../own';

/**
 * Resources on a Trifold sheet (ADR 0074): spell slots spent, limited-use features, hit dice and
 * Heroic Inspiration, with short and long rests. Pure: the sheet screens call these and save the
 * sheet. At a table HP and death saves stay the table's, and a hit die's healing is sent to it
 * as an HP change; away from one the sheet keeps them (`play.ts`, ADR 0090).
 */

export type HitDie = '6' | '8' | '10' | '12';

/** Each class's hit die, by name; the SRD's classes. */
const HIT_DIE: Readonly<Record<string, HitDie>> = {
  barbarian: '12',
  fighter: '10',
  paladin: '10',
  ranger: '10',
  bard: '8',
  cleric: '8',
  druid: '8',
  monk: '8',
  rogue: '8',
  warlock: '8',
  sorcerer: '6',
  wizard: '6',
};

/** A class's hit die by its name; d8 for one Trifold does not know. */
export function hitDieOf(className: string): HitDie {
  return own(HIT_DIE, normalizeKey(className)) ?? '8';
}

/**
 * A class row's hit die from its definition, for a caller that has the definitions in hand
 * (ADR 0085): a book's class has the die its record gives, whatever its name. Undefined for a
 * row no definition matches; its name decides then.
 */
export type HitDieLookup = (row: Sheet['classes'][number]) => number | undefined;

/** A definition's die as one the sheet counts: the nearest of d6, d8, d10 and d12. */
function countedDie(sides: number): HitDie {
  return sides <= 6 ? '6' : sides <= 8 ? '8' : sides <= 10 ? '10' : '12';
}

export interface HitDicePool {
  die: HitDie;
  total: number;
  left: number;
}

/** Hit dice by die size, largest first: one per class level, less those spent. */
export function hitDice(
  sheet: Pick<Sheet, 'classes' | 'hitDiceUsed'>,
  dieOf?: HitDieLookup,
): HitDicePool[] {
  const totals = new Map<HitDie, number>();
  for (const c of sheet.classes) {
    if (!c.name.trim()) continue;
    const defined = dieOf?.(c);
    const die = defined ? countedDie(defined) : hitDieOf(c.name);
    totals.set(die, (totals.get(die) ?? 0) + c.level);
  }
  return [...totals.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([die, total]) => ({
      die,
      total,
      left: Math.max(0, total - (sheet.hitDiceUsed?.[die] ?? 0)),
    }));
}

/**
 * One hit die spent: the die rolled plus Constitution, at least 1. Returns the sheet with the
 * die marked spent and the hit points it heals, or null when none of that size is left.
 */
export function spendHitDie(
  sheet: Sheet,
  die: HitDie,
  roll: (sides: number) => number,
  dieOf?: HitDieLookup,
): { sheet: Sheet; healed: number; rolled: number } | null {
  const pool = hitDice(sheet, dieOf).find((p) => p.die === die);
  if (!pool || pool.left <= 0) return null;
  const rolled = roll(Number(die));
  const healed = Math.max(1, rolled + scoreModifier(sheet.abilities.con));
  return {
    sheet: {
      ...sheet,
      hitDiceUsed: { ...sheet.hitDiceUsed, [die]: (sheet.hitDiceUsed?.[die] ?? 0) + 1 },
    },
    healed,
    rolled,
  };
}

/** Spell slots of one level (1st first, like `slots`): how many, and how many are left. */
export function slotsAt(
  sheet: Pick<Sheet, 'slots' | 'slotsUsed'>,
  level: number,
): {
  max: number;
  left: number;
} {
  const max = sheet.slots[level - 1] ?? 0;
  return { max, left: Math.max(0, max - (sheet.slotsUsed?.[level - 1] ?? 0)) };
}

/**
 * Marks `used` slots of one level spent, held between none and all of them. The sheet the
 * slot pips and the cast action save.
 */
export function setSlotsUsed(sheet: Sheet, level: number, used: number): Sheet {
  const max = sheet.slots[level - 1] ?? 0;
  const slotsUsed = [...(sheet.slotsUsed ?? [])];
  while (slotsUsed.length < level) slotsUsed.push(0);
  slotsUsed[level - 1] = Math.min(max, Math.max(0, used));
  return { ...sheet, slotsUsed };
}

/** One pool of slots at a level: how many, and how many are left. */
export interface SlotPool {
  max: number;
  left: number;
}

/**
 * A Pact Magic pool worked out again (Level up, a change to classes or slots), keeping which of
 * its slots were spent while its slot level is the same: a pool that forgot would take another
 * class's spent slot at that level for its own, and a short rest would give that one back.
 */
export function withPactUsed(
  before: Sheet['pactSlots'],
  next: { level: number; count: number },
): NonNullable<Sheet['pactSlots']> {
  if (before?.used === undefined || before.level !== next.level) return next;
  return { ...next, used: Math.min(before.used, next.count) };
}

/**
 * The Pact Magic pool (ADR 0085 item 6) on a sheet whose slots also hold another class's
 * (`pactSlots`): its slot level, its slots and those left. Its spent slots are `pactSlots.used`,
 * or, on a sheet from before that was kept, the first spent at its level, as a short rest has
 * always counted them; never more than are spent there. Null on a sheet with no such pool.
 */
export function pactPool(
  sheet: Pick<Sheet, 'slots' | 'slotsUsed' | 'pactSlots'>,
): (SlotPool & { level: number; used: number }) | null {
  const p = sheet.pactSlots;
  if (!p) return null;
  const max = Math.min(p.count, sheet.slots[p.level - 1] ?? 0);
  if (max <= 0) return null;
  const spent = sheet.slotsUsed?.[p.level - 1] ?? 0;
  const used = Math.max(0, Math.min(p.used ?? spent, max, spent));
  return { level: p.level, max, left: max - used, used };
}

/**
 * A level's slots as the Spells tab shows them: the Pact Magic pool at its level (`pact`), and
 * the rest (`other`, null when every slot there is Pact Magic's). Without a Pact Magic pool, all
 * of them are `other`.
 */
export function slotPools(
  sheet: Pick<Sheet, 'slots' | 'slotsUsed' | 'pactSlots'>,
  level: number,
): { other: SlotPool | null; pact: SlotPool | null } {
  const all = slotsAt(sheet, level);
  const pool = pactPool(sheet);
  if (!pool || pool.level !== level) return { other: all.max > 0 ? all : null, pact: null };
  const max = all.max - pool.max;
  const spent = all.max - all.left;
  return {
    other: max > 0 ? { max, left: Math.max(0, max - (spent - pool.used)) } : null,
    pact: { max: pool.max, left: pool.left },
  };
}

/**
 * Marks `used` slots of one pool spent, from its pips: the Pact Magic pool, or the other slots of
 * its level. The level's spent count follows, and the other pool stays as it was.
 */
export function setPoolUsed(
  sheet: Sheet,
  level: number,
  pool: 'pact' | 'other',
  used: number,
): Sheet {
  const pact = pactPool(sheet);
  if (!pact || pact.level !== level) return setSlotsUsed(sheet, level, used);
  const { other } = slotPools(sheet, level);
  const otherMax = other?.max ?? 0;
  const otherUsed = otherMax - (other?.left ?? 0);
  const pactUsed = pool === 'pact' ? Math.min(pact.max, Math.max(0, used)) : pact.used;
  const restUsed = pool === 'other' ? Math.min(otherMax, Math.max(0, used)) : otherUsed;
  return {
    ...setSlotsUsed(sheet, level, pactUsed + restUsed),
    pactSlots: { ...sheet.pactSlots!, used: pactUsed },
  };
}

/**
 * Casting with a slot of `level`: one more spent, or null when none of that level is left. At the
 * Pact Magic pool's level a Pact Magic slot goes first, as it comes back on a short rest.
 */
export function spendSlot(sheet: Sheet, level: number): Sheet | null {
  const { max, left } = slotsAt(sheet, level);
  if (left <= 0) return null;
  const pact = pactPool(sheet);
  if (pact && pact.level === level) {
    const { other } = slotPools(sheet, level);
    if (pact.left > 0) return setPoolUsed(sheet, level, 'pact', pact.used + 1);
    return setPoolUsed(sheet, level, 'other', other!.max - other!.left + 1);
  }
  return setSlotsUsed(sheet, level, max - left + 1);
}

/** The slot levels a spell of `level` can be cast with: its own and every higher one there is. */
export function slotChoices(
  sheet: Pick<Sheet, 'slots' | 'slotsUsed'>,
  level: number,
): { level: number; max: number; left: number }[] {
  const out: { level: number; max: number; left: number }[] = [];
  for (let l = Math.max(1, level); l <= sheet.slots.length; l++) {
    const { max, left } = slotsAt(sheet, l);
    if (max > 0) out.push({ level: l, max, left });
  }
  return out;
}

/**
 * The rolls an opened spell offers on a character's sheet: only the ones this character can
 * use. A compendium spell lists a roll for every level (Cure Wounds 2d8 at level 1 to 18d8 at
 * level 9); `level` means the slot for a spell of level 1 or more, and the character's level for
 * a cantrip (DATA-FORMATS.md §2, `<roll level>`). A spell keeps the rolls from its own level to
 * the highest slot the sheet has; a cantrip keeps the one for the character's level, the
 * highest at or under it, its level-0 roll being the first step (Fire Bolt 1d10 at 0, 2d10 at
 * 5). A roll with no level is always kept.
 */
export function spellRollsFor<R extends { level?: number | undefined }>(
  rolls: readonly R[],
  spellLevel: number,
  sheet: Pick<Sheet, 'slots' | 'classes'>,
): R[] {
  if (spellLevel === 0) {
    const level = characterLevel(sheet);
    const tiers = rolls
      .map((r) => r.level)
      .filter((l): l is number => l !== undefined && l <= level);
    const tier = tiers.length ? Math.max(...tiers) : null;
    return rolls.filter((r) => r.level === undefined || r.level === tier);
  }
  const highest = sheet.slots.reduce((top, n, i) => (n > 0 ? i + 1 : top), 0);
  const top = Math.max(spellLevel, highest);
  return rolls.filter((r) => r.level === undefined || (r.level >= spellLevel && r.level <= top));
}

/** A higher-level section, or a sentence that names casting with a higher slot. */
const HIGHER_SLOT =
  /\bat higher levels\b|\bhigher-level spell slot\b|\bspell slot of \w+ level or higher\b|\bslot levels? above\b/i;

/**
 * Whether casting a spell with a higher slot does more than with its own: its rolls change by
 * slot, or its text says what a higher slot does (the SRDs' "Using a Higher-Level Spell Slot",
 * compendium XML's "At Higher Levels"). A cantrip has no slot. Cast at shows a line for each
 * higher slot only for a spell that does (ADR 0089).
 */
export function spellUpcasts(spell: {
  level: number;
  text: string;
  rolls: readonly { level?: number | undefined }[];
}): boolean {
  if (spell.level === 0) return false;
  if (spell.rolls.some((r) => r.level !== undefined && r.level > spell.level)) return true;
  return HIGHER_SLOT.test(spell.text);
}

/**
 * Casting a spell (docs/CHARACTER-SHEET.md, items 13 and 14): a cantrip spends nothing, any
 * other spell a slot of `slotLevel` (its own level or higher, to upcast). A concentration spell
 * becomes what the character concentrates on, ending the one before (`ended`). Null when that
 * slot is spent or below the spell's level.
 */
export function castSpell(
  sheet: Sheet,
  spell: Pick<Sheet['spells'][number], 'id' | 'name' | 'level' | 'ref'>,
  slotLevel: number,
  concentration: boolean,
): { sheet: Sheet; ended: string | null } | null {
  let next = sheet;
  if (spell.level > 0) {
    if (slotLevel < spell.level) return null;
    const spent = spendSlot(sheet, slotLevel);
    if (!spent) return null;
    next = spent;
  }
  if (!concentration) return { sheet: next, ended: null };
  const ended = sheet.concentrating?.name ?? null;
  return {
    sheet: {
      ...next,
      concentrating: {
        name: spell.name || 'Spell',
        spellId: spell.id,
        ...(spell.ref ? { ref: spell.ref } : {}),
      },
    },
    ended,
  };
}

/** Concentration ends: by hand, or because the spell is done. */
export function endConcentration(sheet: Sheet): Sheet {
  const next = { ...sheet };
  delete next.concentrating;
  return next;
}

/** What a rest brought back, to say so. */
export interface RestResult {
  sheet: Sheet;
  /** Names of what came back: features, "spell slots", "hit dice". */
  restored: string[];
}

const spentSlots = (sheet: Sheet) => (sheet.slotsUsed ?? []).some((n) => n > 0);

/** Items with spent charges that come back on this rest: a short rest, or any rest that is long. */
function refillItems(sheet: Sheet, long: boolean, restored: string[]): Sheet['equipment'] {
  return sheet.equipment.map((item) => {
    if (!item.uses || item.uses.used === 0 || (!long && item.uses.reset !== 'short')) return item;
    restored.push(item.name || 'Item');
    return { ...item, uses: { ...item.uses, used: 0 } };
  });
}

/** What a short rest gives back on a sheet that says which slots are Pact Magic's, in words. */
export function pactSlotsText(pact: NonNullable<Sheet['pactSlots']>): string {
  const slots = pact.count === 1 ? 'slot comes' : 'slots come';
  return `On a short rest, ${pact.count} level ${pact.level} ${slots} back (Pact Magic).`;
}

/**
 * A short rest: features and item charges that recharge on one, and Pact Magic slots. On a sheet
 * that says which of its slots are Pact Magic's (`pactSlots`), up to that many spent slots of
 * that level come back and the rest stay spent; otherwise every slot comes back when
 * `slotsOnShortRest` is set.
 */
export function shortRest(sheet: Sheet): RestResult {
  const restored: string[] = [];
  const features = sheet.features.map((f) => {
    if (!f.uses || f.uses.reset !== 'short' || f.uses.used === 0) return f;
    restored.push(f.name || 'Feature');
    return { ...f, uses: { ...f.uses, used: 0 } };
  });
  const equipment = refillItems(sheet, false, restored);
  let slotsUsed: number[] | null = null;
  let pactSlots = sheet.pactSlots;
  if (sheet.pactSlots) {
    const at = sheet.pactSlots.level - 1;
    // The pool's spent slots; on a sheet from before they were kept, up to its count of those
    // spent at its level, as before.
    const spent = sheet.slotsUsed?.[at] ?? 0;
    const back = Math.min(spent, sheet.pactSlots.used ?? sheet.pactSlots.count);
    if (back > 0) slotsUsed = (sheet.slotsUsed ?? []).map((n, i) => (i === at ? n - back : n));
    if (sheet.pactSlots.used) pactSlots = { ...sheet.pactSlots, used: 0 };
  } else if (sheet.slotsOnShortRest && spentSlots(sheet)) {
    slotsUsed = [];
  }
  if (slotsUsed) restored.push('spell slots');
  return {
    sheet: {
      ...sheet,
      features,
      equipment,
      ...(slotsUsed ? { slotsUsed } : {}),
      ...(pactSlots ? { pactSlots } : {}),
    },
    restored,
  };
}

/**
 * A long rest: every feature's uses, every item's charges (a dawn passes during one) and every
 * slot. Hit dice: all of them under the 2024 rules,
 * up to half the character's total (at least one) under the 2014 rules, largest dice first.
 */
export function longRest(
  sheet: Sheet,
  edition: CharacterEdition,
  dieOf?: HitDieLookup,
): RestResult {
  const restored: string[] = [];
  const features = sheet.features.map((f) => {
    if (!f.uses || f.uses.used === 0) return f;
    restored.push(f.name || 'Feature');
    return { ...f, uses: { ...f.uses, used: 0 } };
  });
  const equipment = refillItems(sheet, true, restored);
  if (spentSlots(sheet)) restored.push('spell slots');

  const pools = hitDice(sheet, dieOf);
  const spent = pools.reduce((n, p) => n + (p.total - p.left), 0);
  let hitDiceUsed: Sheet['hitDiceUsed'] = {};
  if (edition === '2014') {
    const total = pools.reduce((n, p) => n + p.total, 0);
    let back = Math.max(1, Math.floor(total / 2));
    hitDiceUsed = { ...sheet.hitDiceUsed };
    for (const p of pools) {
      const used = hitDiceUsed[p.die] ?? 0;
      const take = Math.min(used, back);
      hitDiceUsed[p.die] = used - take;
      back -= take;
    }
  }
  if (spent > 0) restored.push('hit dice');
  return {
    // Eight hours outlast any concentration a character keeps up.
    sheet: endConcentration({
      ...sheet,
      features,
      equipment,
      slotsUsed: [],
      hitDiceUsed,
      ...(sheet.pactSlots?.used ? { pactSlots: { ...sheet.pactSlots, used: 0 } } : {}),
    }),
    restored,
  };
}
