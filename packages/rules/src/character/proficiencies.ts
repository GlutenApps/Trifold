import { own } from '../own';
/**
 * Other proficiencies and languages, as the editor shows them (ADR 0084): one stored string
 * ("Armor: light, medium. Languages: Common, Dwarvish.") read into groups of entries and written
 * back the same way. Sentences that name no group, or a group Trifold doesn't know, go under Other,
 * each kept whole. The sheet lists the same sentences one by one (`proficiencyLines`), under the
 * same labels. Pure.
 */

export type ProficiencyGroup = 'Armor' | 'Weapons' | 'Tools' | 'Languages' | 'Other';
export const PROFICIENCY_GROUPS: readonly ProficiencyGroup[] = [
  'Armor',
  'Weapons',
  'Tools',
  'Languages',
  'Other',
];

const GROUP_OF: Readonly<Record<string, Exclude<ProficiencyGroup, 'Other'>>> = {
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

/** What the sheet and the editor call each group. */
export const PROFICIENCY_LABEL: Readonly<Record<ProficiencyGroup, string>> = {
  Armor: 'Armor',
  Weapons: 'Weapons',
  Tools: 'Tools',
  Languages: 'Languages',
  Other: 'Other',
};

/** One sentence of the stored string: its group when Trifold knows its label, and its two halves. */
interface ProficiencySentence {
  /** The group a known label names ("Armour" is Armor); none for another label or no label. */
  group?: Exclude<ProficiencyGroup, 'Other'>;
  /** The label as written, or null for a sentence with no colon. */
  label: string | null;
  /** What follows the label, or the whole sentence when there is none. */
  value: string;
  /** The sentence as written. */
  whole: string;
}

/** The stored string cut into its sentences, one per full stop or line. */
function proficiencySentences(raw: string): ProficiencySentence[] {
  const out: ProficiencySentence[] = [];
  for (const sentence of normalizeProficiencyText(raw).split(/\.\s+|\.$|\n+/)) {
    const s = sentence.trim();
    if (!s) continue;
    const at = s.indexOf(':');
    if (at <= 0) {
      out.push({ label: null, value: s, whole: s });
      continue;
    }
    const label = s.slice(0, at).trim();
    const group = own(GROUP_OF, label.toLowerCase());
    out.push({
      ...(group ? { group } : {}),
      label,
      value: s.slice(at + 1).trim(),
      whole: s,
    });
  }
  return out;
}

/**
 * The stored string as the sheet lists it: one label and value per sentence, in the order
 * written. A label Trifold knows reads as its group's (`PROFICIENCY_LABEL`); any other label is
 * shown as written, and a sentence with none has no label.
 */
export function proficiencyLines(raw: string): { label: string | null; value: string }[] {
  return proficiencySentences(raw).map((s) => ({
    label: s.group ? PROFICIENCY_LABEL[s.group] : s.label,
    value: s.value,
  }));
}

export function parseProficiencies(raw: string): Proficiencies {
  const out: Proficiencies = { Armor: [], Weapons: [], Tools: [], Languages: [], Other: [] };
  for (const s of proficiencySentences(raw)) {
    if (!s.group) {
      out.Other.push(s.whole);
      continue;
    }
    for (const item of s.value.split(/[,;]/)) {
      const v = item.trim();
      if (v && !out[s.group].includes(v)) out[s.group].push(v);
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
