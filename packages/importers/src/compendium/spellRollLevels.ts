import type { Roll } from '@trifold/schema';

/**
 * Levels for a spell's rolls that a compendium file lists without them (DATA-FORMATS.md §2.14).
 * Some files give a spell one `<roll>` per slot (3d8, 4d8 … 11d8) or a cantrip one per step
 * (1d8 … 4d8) with no `level`, so every roll looked like it belonged to every level. A level is
 * filled in only where the spell's own text says how it scales and the rolls match it exactly:
 *
 * - A levelled spell: the text says "increases by 1d8 for each slot level above 1st" (or "for
 *   every slot level", "for each spell slot level above 1"), the spell is that level, and its
 *   unlabelled rolls of that die number one per slot from its level to 9th, each adding that
 *   many dice. "For every two slot levels" never matches, so a spell that scales more slowly is
 *   left as written.
 * - A cantrip: the text names its steps, "when you reach 5th level (2d8), 11th level (3d8), and
 *   17th level (4d8)" (or "levels 5 (2d10), 11 (3d10)…"), each step's dice is one of its
 *   unlabelled rolls in that order, and a smaller roll of the same die comes before them: that
 *   one is the first step, at level 0, as compendium XML has it.
 *
 * Any other roll keeps no level, and a roll that has one is never changed. Anything that does not
 * fit is returned as it was.
 */
export function levelSpellRolls(level: number, rolls: Roll[], text: string): Roll[] {
  if (rolls.length < 2) return rolls;
  return level === 0 ? cantripSteps(rolls, text) : slotLadder(level, rolls, text);
}

/** "3d8" or "2d8+SPELL": the count, the die and what follows. */
function dice(roll: Roll): { count: number; sides: number; rest: string } | null {
  const m = /^(\d+)d(\d+)(.*)$/i.exec(roll.dice);
  return m ? { count: Number(m[1]), sides: Number(m[2]), rest: m[3]!.toLowerCase() } : null;
}

/** "the damage increases by 1d8 for each slot level above 1st". */
const PER_SLOT =
  /\bincrease[sd]?\b[^.]*?\bby (\d+)d(\d+),? for (?:each|every) (?:spell )?slot level above (?:the )?(\d)(?:st|nd|rd|th)?\b/gi;

function slotLadder(level: number, rolls: Roll[], text: string): Roll[] {
  let out = rolls;
  for (const m of text.matchAll(PER_SLOT)) {
    if (Number(m[3]) !== level) continue;
    const per = Number(m[1]);
    const sides = Number(m[2]);
    const at = out.flatMap((r, i) => (dice(r)?.sides === sides ? [i] : []));
    if (at.length !== 10 - level || at.some((i) => out[i]!.level !== undefined)) continue;
    const ds = at.map((i) => dice(out[i]!)!);
    const ladder = ds.every(
      (d, k) => d.rest === ds[0]!.rest && (k === 0 || d.count - ds[k - 1]!.count === per),
    );
    if (!ladder) continue;
    out = out.map((r, i) => (at.includes(i) ? { ...r, level: level + at.indexOf(i) } : r));
  }
  return out;
}

/** The sentence that names a cantrip's steps, and each step in it: "5th level (2d8)", "11 (3d10)". */
const REACH = /when you reach[^.]*/i;
const STEP = /\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+level)?\s*\((\d+d\d+)\)/gi;

function cantripSteps(rolls: Roll[], text: string): Roll[] {
  const sentence = REACH.exec(text)?.[0];
  if (!sentence) return rolls;
  const steps = [...sentence.matchAll(STEP)].map((m) => ({ at: Number(m[1]), dice: m[2]! }));
  if (
    !steps.length ||
    steps.some((s, k) => s.at < 1 || s.at > 20 || (k > 0 && s.at <= steps[k - 1]!.at))
  )
    return rolls;

  // Each step's dice, in order, among the rolls with no level.
  const found: number[] = [];
  let from = 0;
  for (const s of steps) {
    const i = rolls.findIndex(
      (r, j) => j >= from && r.level === undefined && r.dice.toLowerCase() === s.dice.toLowerCase(),
    );
    if (i < 0) return rolls;
    found.push(i);
    from = i + 1;
  }
  // The first step: the nearest roll before them of the same die with fewer dice.
  const first = dice(rolls[found[0]!]!)!;
  let base = -1;
  for (let j = found[0]! - 1; j >= 0; j--) {
    const d = dice(rolls[j]!);
    if (rolls[j]!.level === undefined && d && d.sides === first.sides && d.count < first.count) {
      base = j;
      break;
    }
  }
  if (base < 0) return rolls;
  return rolls.map((r, i) => {
    if (i === base) return { ...r, level: 0 };
    const k = found.indexOf(i);
    return k >= 0 ? { ...r, level: steps[k]!.at } : r;
  });
}
