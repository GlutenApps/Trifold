import type { Sheet, Skill } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { formatProficiencies, parseProficiencies, type Proficiencies } from './proficiencies';
import { own } from '../own';

/**
 * What a class gives when it is not the one a character started in (ADR 0085 item 6): only some of its starting proficiencies, as the multiclassing rules list them. Its
 * saving throws and starting equipment are never given.
 * - **2024:** each class's "As a Multiclass Character" lines in the SRD 5.2.1, which the snapshot
 *   does not hold; kept here by class key (`SRD_2024_MULTICLASS`).
 * - **2014:** the SRD 5.1's Multiclassing Proficiencies table, read from its rule text
 *   (`multiclassGainsFromRule`), as the prerequisites are.
 * A class neither names (a book's own) gives null: the player adds what its book says by hand.
 */
export interface MulticlassGain {
  armor: string[];
  weapons: string[];
  tools: string[];
  /** A tool the player names: "Musical instrument". */
  toolChoice: string | null;
  /** One skill to pick: any skill, or one from the class's own skill list. */
  skill: 'any' | 'class' | null;
}

const gain = (g: Partial<MulticlassGain>): MulticlassGain => ({
  armor: [],
  weapons: [],
  tools: [],
  toolChoice: null,
  skill: null,
  ...g,
});

const LIGHT_MEDIUM_SHIELDS = ['Light armor', 'Medium armor', 'Shields'];

/** The SRD 5.2.1's "As a Multiclass Character" proficiencies, by class key. */
export const SRD_2024_MULTICLASS: Readonly<Record<string, MulticlassGain>> = {
  barbarian: gain({ weapons: ['Martial weapons'], armor: ['Shields'] }),
  bard: gain({ armor: ['Light armor'], skill: 'any', toolChoice: 'Musical instrument' }),
  cleric: gain({ armor: LIGHT_MEDIUM_SHIELDS }),
  druid: gain({ armor: ['Light armor', 'Shields'] }),
  fighter: gain({ weapons: ['Martial weapons'], armor: LIGHT_MEDIUM_SHIELDS }),
  monk: gain({}),
  paladin: gain({ weapons: ['Martial weapons'], armor: LIGHT_MEDIUM_SHIELDS }),
  ranger: gain({ weapons: ['Martial weapons'], armor: LIGHT_MEDIUM_SHIELDS, skill: 'class' }),
  rogue: gain({ armor: ['Light armor'], tools: ["Thieves' Tools"], skill: 'class' }),
  sorcerer: gain({}),
  warlock: gain({ armor: ['Light armor'] }),
  wizard: gain({}),
};

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** One cell of the SRD 5.1's table ("Light armor, one skill of your choice, …") read. */
function gainFromCell(cell: string): MulticlassGain {
  const out = gain({});
  // "(druids will not wear armor or use shields made of metal)": a note, not a proficiency.
  const items = cell
    .replace(/\([^)]*\)/g, '')
    .split(',')
    .map((x) => x.trim().replace(/[’`]/g, "'"))
    .filter((x) => x && x !== '-' && x !== '—');
  for (const item of items) {
    const lower = item.toLowerCase();
    if (/\bskill\b/.test(lower)) out.skill = /class/.test(lower) ? 'class' : 'any';
    else if (/of your choice/.test(lower))
      out.toolChoice = capital(
        lower.replace(/^(one|a|an)\s+/, '').replace(/\s+of your choice$/, ''),
      );
    else if (/armor|shield/.test(lower)) out.armor.push(capital(item));
    else if (/tools?\b|kit\b/.test(lower)) out.tools.push(capital(item));
    else out.weapons.push(capital(item));
  }
  return out;
}

/**
 * The SRD 5.1's Multiclassing Proficiencies table, by class key. Empty when the text is not the
 * rule that holds it (another rule's two-column table is not read). A class gaining nothing ("-") is kept, with nothing.
 */
export function multiclassGainsFromRule(text: string): Map<string, MulticlassGain> {
  const out = new Map<string, MulticlassGain>();
  if (!/multiclassing proficiencies/i.test(text)) return out;
  for (const line of text.split(/\r?\n/)) {
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length !== 2 || /^-+$/.test(cells[0]!) || /^class$/i.test(cells[0]!)) continue;
    out.set(normalizeKey(cells[0]!), gainFromCell(cells[1]!));
  }
  return out;
}

/** What a class gives as a new class, for the edition; null when the rules do not name it. */
export function multiclassGain(
  cls: { key: string; name: string },
  edition: '2014' | '2024',
  table2014?: ReadonlyMap<string, MulticlassGain>,
): MulticlassGain | null {
  const keys = [normalizeKey(cls.key), normalizeKey(cls.name)];
  for (const k of keys) {
    const g = edition === '2014' ? table2014?.get(k) : own(SRD_2024_MULTICLASS, k);
    if (g) return g;
  }
  return null;
}

/** "Light, Medium, and Heavy armor and Shields" → light, medium, heavy, shields. */
function plainWords(entries: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    for (const part of e.toLowerCase().split(/\band\b|,/)) {
      const w = part
        .replace(/[’`]/g, "'")
        .replace(/\b(armor|armour|weapons?|training|proficiency|with)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (w) out.add(w);
    }
  }
  return out;
}

/** Whether a group already holds an entry: "Light armor" in "Light, Medium, … armor", "All armor". */
function holds(group: readonly string[], entry: string): boolean {
  const words = plainWords(group);
  const [want] = [...plainWords([entry])];
  if (!want) return true;
  if (words.has(want)) return true;
  return /armor|armour/i.test(entry) && !/shield/i.test(entry) && words.has('all');
}

/**
 * The sheet with a new class's proficiencies added (ADR 0085 item 6): the armour, weapons and
 * tools it gives that the sheet's Other proficiencies do not already name, the tool the player
 * named, and the skill picked marked proficient (an Expertise stays). Nothing else changes.
 */
export function withMulticlassGain(
  sheet: Pick<Sheet, 'otherProficiencies' | 'skills'>,
  g: MulticlassGain,
  picks: { skill?: Skill | undefined; tool?: string | undefined } = {},
): Pick<Sheet, 'otherProficiencies' | 'skills'> {
  const groups: Proficiencies = parseProficiencies(sheet.otherProficiencies);
  const add = (group: 'Armor' | 'Weapons' | 'Tools', entries: readonly string[]) => {
    for (const e of entries) if (e.trim() && !holds(groups[group], e)) groups[group].push(e.trim());
  };
  add('Armor', g.armor);
  add('Weapons', g.weapons);
  add('Tools', [...g.tools, ...(g.toolChoice && picks.tool?.trim() ? [picks.tool.trim()] : [])]);
  const before = parseProficiencies(sheet.otherProficiencies);
  const changed = (['Armor', 'Weapons', 'Tools'] as const).some(
    (k) => groups[k].length !== before[k].length,
  );
  const skills = { ...sheet.skills };
  if (g.skill && picks.skill && !skills[picks.skill]) skills[picks.skill] = 'proficient';
  return {
    otherProficiencies: changed ? formatProficiencies(groups) : sheet.otherProficiencies,
    skills,
  };
}

/** The gain in words for Level up: "Martial weapons, Shields, one skill from the Rogue's list". */
export function multiclassGainText(g: MulticlassGain, className: string): string {
  const parts = [
    ...g.armor,
    ...g.weapons,
    ...g.tools,
    ...(g.toolChoice ? [`one ${g.toolChoice.toLowerCase()} of your choice`] : []),
    ...(g.skill === 'any'
      ? ['one skill of your choice']
      : g.skill === 'class'
        ? [`one skill from the ${className}'s list`]
        : []),
  ];
  return parts.join(', ');
}
