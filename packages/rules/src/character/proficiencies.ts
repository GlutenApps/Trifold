/**
 * Other proficiencies and languages, as the editor shows them (ADR 0084): one stored string
 * ("Armor: light, medium. Languages: Common, Dwarvish.") read into groups of entries and written
 * back the same way. Sentences that name no group, or a group Trifold doesn't know, go under Other,
 * each kept whole. Pure.
 */

export type ProficiencyGroup = 'Armor' | 'Weapons' | 'Tools' | 'Languages' | 'Other';
export const PROFICIENCY_GROUPS: readonly ProficiencyGroup[] = [
  'Armor',
  'Weapons',
  'Tools',
  'Languages',
  'Other',
];

const GROUP_OF: Readonly<Record<string, ProficiencyGroup>> = {
  armor: 'Armor',
  armour: 'Armor',
  weapon: 'Weapons',
  weapons: 'Weapons',
  tool: 'Tools',
  tools: 'Tools',
  language: 'Languages',
  languages: 'Languages',
};

export type Proficiencies = Record<ProficiencyGroup, string[]>;

export function parseProficiencies(text: string): Proficiencies {
  const out: Proficiencies = { Armor: [], Weapons: [], Tools: [], Languages: [], Other: [] };
  for (const sentence of text.split(/\.\s+|\.$|\n+/)) {
    const s = sentence.trim();
    if (!s) continue;
    const at = s.indexOf(':');
    const group = at > 0 ? GROUP_OF[s.slice(0, at).trim().toLowerCase()] : undefined;
    if (!group) {
      out.Other.push(s);
      continue;
    }
    for (const item of s.slice(at + 1).split(/[,;]/)) {
      const v = item.trim();
      if (v && !out[group].includes(v)) out[group].push(v);
    }
  }
  return out;
}

/** Back to the one string, in a fixed order: "Armor: light, medium. Languages: Common." */
export function formatProficiencies(p: Proficiencies): string {
  const parts: string[] = [];
  for (const group of PROFICIENCY_GROUPS) {
    if (group === 'Other') continue;
    if (p[group].length) parts.push(`${group}: ${p[group].join(', ')}.`);
  }
  for (const other of p.Other) parts.push(/[.!?]$/.test(other) ? other : `${other}.`);
  return parts.join(' ');
}
