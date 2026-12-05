import type { Roll } from '@trifold/schema';
import type { O5eSpell } from './types';

/**
 * A spell's rolls from the snapshot (DATA-FORMATS.md §4): what the data
 * gives, and what its text says in the SRDs' own fixed wording where the data leaves it out.
 *
 * - `damage_roll` at the spell's level, and each `slot_level_N` casting option's roll at N.
 * - A cantrip's `player_level_N` options are its steps by character level (5, 11 and 17; the 2014
 *   snapshot repeats every level, so only the levels where the dice change are kept). Its own
 *   roll stays at level 0, the first step, as compendium XML has it.
 * - The caster's modifier: where the text gives the roll's dice "plus your spellcasting ability
 *   modifier" (or "+ your …"), every roll of the spell carries `+SPELL` (ADR 0089), which the
 *   sheet fills in and the compendium names.
 * - Healing: a roll with no damage type on a spell whose text has a creature regain hit points.
 * - Where the data has no roll (the 2014 snapshot's healing spells and four of its cantrips), the
 *   text is read in two wordings only: "equal to 1d8 + your spellcasting ability modifier" with
 *   "increases by 1d8 for each slot level above 1st" (or "for every two slot levels"), and a
 *   cantrip's "take 1d6 acid damage" with "when you reach 5th level (2d6), 11th level (3d6), and
 *   17th level (4d6)", and only in a text that names one set of dice. Nothing else in a text
 *   becomes a roll.
 */
export function spellRolls(raw: O5eSpell, desc: string, higher: string): Roll[] {
  const level = raw.level ?? 0;
  const types = (raw.damage_types ?? [])
    .map((d) => (typeof d === 'string' ? d : (d.name ?? d.key ?? '')))
    .filter(Boolean)
    .join(', ');
  const heals = /\bregains?\b[^.]*\bhit points\b/i.test(desc);
  let label = types ? `${types} damage` : heals ? 'Healing' : 'Damage';

  let base = squash(raw.damage_roll ?? '');
  let modifier = !!base && namesModifier(desc, base);
  // The text is read only where it names one set of dice, so a spell with several options (one
  // hand or another) never gets one of them as its roll.
  if (!base && oneDice(desc)) {
    const withMod = MOD_SENTENCE.exec(desc);
    const cantrip = level === 0 ? CANTRIP_DAMAGE.exec(desc) : null;
    if (withMod) {
      base = squash(withMod[2]!);
      modifier = true;
      const type = /\b(\w+) damage\b/i.exec(withMod[1]!)?.[1];
      label = type ? `${type.toLowerCase()} damage` : heals ? 'Healing' : label;
    } else if (cantrip) {
      base = squash(cantrip[1]!);
      label = `${cantrip[2]!.toLowerCase()} damage`;
    }
  }

  const rolls: Roll[] = [];
  const add = (dice: string, at: number) =>
    rolls.push({ dice: modifier ? `${dice}+SPELL` : dice, description: label, level: at });

  if (level === 0) {
    if (!base) return rolls;
    // A cantrip's level-0 roll is its first step, as in compendium XML (DATA-FORMATS.md §2).
    add(base, 0);
    for (const s of cantripSteps(raw, `${desc}\n${higher}`)) add(s.dice, s.level);
    return rolls;
  }

  if (base) add(base, level);
  // A spell with no roll of its own may still have them at higher slots (Glyph of Warding).
  const slots = (raw.casting_options ?? [])
    .map((o) => ({ m: /^slot_level_(\d+)$/.exec(o.type ?? ''), dice: squash(o.damage_roll ?? '') }))
    .filter((o) => o.m?.[1] && o.dice);
  if (slots.length) {
    for (const o of slots) add(o.dice, Number(o.m![1]));
  } else if (base) {
    for (const s of slotSteps(base, level, higher)) add(s.dice, s.level);
  }
  return rolls;
}

/** Whether a text names a single set of dice ("1d8", however often). */
function oneDice(text: string): boolean {
  return new Set([...text.matchAll(/\b\d+d\d+\b/gi)].map((m) => m[0].toLowerCase())).size === 1;
}

/** "1d4 + 1" → "1d4+1". */
const squash = (dice: string) => dice.replace(/\s+/g, '');

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "... equal to 1d8 + your spellcasting ability modifier": the sentence before, and the dice. */
const MOD_SENTENCE =
  /([^.]*?)\b(\d+d\d+(?:\s*\+\s*\d+)?)\s*(?:\+|plus)\s*your spellcasting ability modifier/i;

/** A cantrip's "take 1d6 acid damage". */
const CANTRIP_DAMAGE = /\btakes?\s+(\d+d\d+)\s+(\w+)\s+damage\b/i;

/** Whether the text gives these dice plus the caster's modifier. */
function namesModifier(desc: string, dice: string): boolean {
  // "1d4+1" as the text may write it: "1d4 + 1".
  const written = dice.split('+').map(escape).join('\\s*\\+\\s*');
  return new RegExp(
    `\\b${written}\\s*(?:\\+|plus)\\s*your spellcasting ability modifier`,
    'i',
  ).test(desc);
}

/** A cantrip's steps by character level, from its options, else from its text. */
function cantripSteps(raw: O5eSpell, text: string): { dice: string; level: number }[] {
  const options = (raw.casting_options ?? [])
    .map((o) => ({
      m: /^player_level_(\d+)$/.exec(o.type ?? ''),
      dice: squash(o.damage_roll ?? ''),
    }))
    .filter((o) => o.m?.[1] && o.dice)
    .map((o) => ({ dice: o.dice, level: Number(o.m![1]) }))
    .sort((a, b) => a.level - b.level);
  const found = options.length
    ? options
    : [...text.matchAll(/\b(5|11|17)th level \((\d+d\d+)\)/gi)].map((m) => ({
        dice: squash(m[2]!),
        level: Number(m[1]),
      }));
  // The 2014 snapshot lists every level from 5 to 20: keep the ones where the dice change.
  return found.filter((s, i) => i === 0 || s.dice !== found[i - 1]!.dice);
}

/**
 * A levelled spell's rolls at higher slots from "increases by 1d8 for each slot level above 1st"
 * (or "for every two slot levels above the 2nd"), when the base is the same die.
 */
function slotSteps(base: string, level: number, higher: string) {
  const m =
    /increases by (\d+)d(\d+) for (each|every two) slot levels? above (?:the )?(\d)(?:st|nd|rd|th)/i.exec(
      higher,
    );
  const b = /^(\d+)d(\d+)(.*)$/.exec(base);
  if (!m || !b || m[2] !== b[2]) return [];
  const per = Number(m[1]);
  const every = m[3]!.toLowerCase() === 'each' ? 1 : 2;
  const above = Number(m[4]);
  const out: { dice: string; level: number }[] = [];
  for (let at = Math.max(level, above) + 1; at <= 9; at++) {
    const count = Number(b[1]) + per * Math.floor((at - above) / every);
    out.push({ dice: `${count}d${b[2]}${b[3]}`, level: at });
  }
  return out;
}
