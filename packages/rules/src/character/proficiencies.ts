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

/** "=== ARMOR ===": a heading line, as some exported PDF sheets write the field. */
const HEADING = /^=+\s*([^=]*?)\s*=+$/;

/** Words an export puts after a weapon's name ("Crossbow, Hand" for Hand Crossbow). */
const INVERTED = new Set(['hand', 'heavy', 'light', 'war']);

/**
 * The field as some exported PDF sheets write it (DATA-FORMATS.md §5.8): a heading line
 * ("=== WEAPONS ===") over the list, a blank line between groups, and a weapon's name turned
 * round ("Crossbow, Hand, Crossbow, Heavy"). Rewritten as Trifold writes it, one line per group:
 * "Weapons: Hand Crossbow, Heavy Crossbow". Text with no heading line is returned as it is.
 */
export function normalizeProficiencyText(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  if (!lines.some((l) => HEADING.test(l))) return text;
  const out: string[] = [];
  let label: string | null = null;
  let items: string[] = [];
  const flush = () => {
    if (label && items.length) {
      const list = items
        .flatMap((l) => l.split(','))
        .map((x) => x.trim())
        .filter(Boolean);
      out.push(`${label}: ${(label === 'Weapons' ? turnedBack(list) : list).join(', ')}`);
    }
    label = null;
    items = [];
  };
  for (const line of lines) {
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const name = heading[1]!.toLowerCase();
      label = name ? name[0]!.toUpperCase() + name.slice(1) : null;
    } else if (line) {
      if (label) items.push(line);
      else out.push(line);
    }
  }
  flush();
  return out.join('\n');
}

/** "Crossbow", "Hand" → "Hand Crossbow": a lone word that qualifies the one-word name before. */
function turnedBack(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    const before = out[out.length - 1];
    if (before && !before.includes(' ') && INVERTED.has(item.toLowerCase())) {
      out[out.length - 1] = `${item} ${before}`;
    } else out.push(item);
  }
  return out;
}

export function parseProficiencies(raw: string): Proficiencies {
  const text = normalizeProficiencyText(raw);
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
