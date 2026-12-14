import type { Ability, CompendiumRecord, Feature, MonsterData } from '@trifold/schema';
import { abilityModifier } from './tables';
import { capitalize } from './text';
import { signed } from './numbers';
import {
  crText,
  initiativeBonus,
  itemTypeName,
  SCHOOL_NAMES,
  SIZE_NAMES,
  speedText,
  spellLevelLabel,
  usesText,
} from './recordFormat';

/**
 * A compendium record laid out to read, with nothing to roll or open (ADR 0103): a record sent
 * in a message, which a phone shows as it is. The Compendium's own page shows more; this keeps
 * what a player needs to read it, in the order the stat block and the record page use.
 */
export interface RecordSheet {
  /** What it is: "Level 3 Evocation", "Medium humanoid, neutral evil", "Wondrous item, rare". */
  kind: string;
  facts: RecordFact[];
  /** A creature's six abilities, each with its modifier and save. */
  abilities?: { name: string; score: number; mod: string; save: string }[];
  /** More facts, under the abilities. */
  details: RecordFact[];
  /** Text before the sections, as paragraphs (a paragraph may hold line breaks). */
  text: string[];
  /** A rule's text, which is markdown, in place of `text`. */
  markdown?: string;
  sections: RecordSection[];
}
export interface RecordFact {
  label: string;
  value: string;
}
export interface RecordSection {
  heading: string;
  intro?: string;
  entries: { name: string; text: string[] }[];
}

const ABILITIES: [Ability, string][] = [
  ['str', 'Str'],
  ['dex', 'Dex'],
  ['con', 'Con'],
  ['int', 'Int'],
  ['wis', 'Wis'],
  ['cha', 'Cha'],
];

/** A record's plain text as paragraphs, split at blank lines as the record page splits it. */
export function paragraphs(text: string | undefined): string[] {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

const fact = (label: string, value: string | undefined | null): RecordFact[] =>
  value && value.trim() ? [{ label, value: value.trim() }] : [];

/** The record as a sheet to read. */
export function recordSheet(record: CompendiumRecord): RecordSheet {
  const empty = { facts: [], details: [], text: [], sections: [] };
  switch (record.kind) {
    case 'monster':
      return monsterSheet(record.data);
    case 'spell': {
      const d = record.data;
      const school = d.school ? ` ${SCHOOL_NAMES[d.school] ?? d.school}` : '';
      return {
        ...empty,
        kind: `${spellLevelLabel(d.level)}${school}${d.ritual ? ' (ritual)' : ''}`,
        facts: [
          ...fact('Casting time', d.time),
          ...fact('Range', d.range),
          ...fact('Components', d.components),
          ...fact('Duration', d.duration),
          ...fact('Classes', d.classes.join(', ')),
        ],
        text: [...paragraphs(d.text), ...paragraphs(d.special)],
      };
    }
    case 'item': {
      const d = record.data;
      const damage = d.dmg1
        ? `${d.dmg1}${d.dmg2 ? ` / ${d.dmg2}` : ''}${d.dmgType ? ` ${d.dmgType}` : ''}`
        : undefined;
      return {
        ...empty,
        kind: [
          itemTypeName(d.typeCode) || 'Item',
          d.rarity,
          d.requiresAttunement ? 'requires attunement' : undefined,
          d.magic ? 'magic' : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
        facts: [
          ...fact('Damage', damage),
          ...fact('Properties', d.properties.join(', ')),
          ...fact('Range', d.range),
          ...fact('AC', d.ac !== undefined ? String(d.ac) : undefined),
          ...fact('Strength', d.strength !== undefined ? String(d.strength) : undefined),
          ...fact('Stealth', d.stealthDisadvantage ? 'disadvantage' : undefined),
          ...fact('Weight', d.weight !== undefined ? `${d.weight} lb.` : undefined),
          ...fact('Value', d.value !== undefined ? `${d.value} gp` : undefined),
          ...fact('Contents', d.contents.map((c) => `${c.quantity} × ${c.name}`).join(', ')),
        ],
        text: paragraphs(d.text),
      };
    }
    case 'feat': {
      const d = record.data;
      return {
        ...empty,
        kind: 'Feat',
        facts: [...fact('Prerequisite', d.prerequisite), ...fact('Proficiencies', d.proficiency)],
        text: paragraphs(d.text),
      };
    }
    case 'condition':
      return { ...empty, kind: 'Condition', text: paragraphs(record.data.text) };
    case 'rule':
      return {
        ...empty,
        kind:
          record.data.section && record.data.section !== record.displayName
            ? `Rule · ${record.data.section}`
            : 'Rule',
        markdown: record.data.text,
      };
    case 'species': {
      const d = record.data;
      return {
        ...empty,
        kind: 'Species',
        facts: [
          ...fact('Size', d.size),
          ...fact('Speed', d.speed),
          ...fact('Other speeds', d.speedOther),
          ...fact('Ability scores', d.ability),
          ...fact('Languages', d.languages),
          ...fact('Skills', d.proficiency),
          ...fact('Weapons', d.weapons),
          ...fact('Armor', d.armor),
          ...fact('Tools', d.tools),
          ...fact('Damage resistances', d.resist),
          ...fact('Damage vulnerabilities', d.vulnerable),
          ...fact('Condition resistances', d.conditionResist),
          ...fact('Condition immunities', d.conditionImmune),
          ...fact('Spellcasting', d.spellAbility),
        ],
        sections: traitSection('Traits', d.traits),
      };
    }
    case 'background': {
      const d = record.data;
      return {
        ...empty,
        kind: 'Background',
        facts: [...fact('Proficiencies', d.proficiency)],
        sections: traitSection('Traits', d.traits),
      };
    }
    case 'class': {
      const d = record.data;
      return {
        ...empty,
        kind: 'Class',
        facts: [
          ...fact('Hit die', d.hd ? `d${d.hd}` : undefined),
          ...fact('Saving throws and skills', d.proficiency),
          ...fact('Skills', d.numSkills ? `Choose ${d.numSkills}` : undefined),
          ...fact('Armor', d.armor),
          ...fact('Weapons', d.weapons),
          ...fact('Tools', d.tools),
          ...fact('Starting wealth', d.wealth),
          ...fact('Spellcasting', d.spellAbility),
        ],
        sections: classSections(d.levels),
      };
    }
  }
}

/**
 * One section per level, in level order: an imported class has several entries for one level
 * (each autolevel), which read as one heading with all their features.
 */
function classSections(
  levels: readonly {
    level: number;
    scoreImprovement?: boolean | undefined;
    features: readonly { name: string; text: string }[];
  }[],
): RecordSection[] {
  const byLevel = new Map<number, { asi: boolean; features: { name: string; text: string }[] }>();
  for (const l of levels) {
    const at = byLevel.get(l.level) ?? { asi: false, features: [] };
    at.asi ||= !!l.scoreImprovement;
    at.features.push(...l.features);
    byLevel.set(l.level, at);
  }
  return [...byLevel]
    .filter(([, l]) => l.features.length > 0)
    .sort(([a], [b]) => a - b)
    .map(([level, l]) => ({
      heading: `Level ${level}${l.asi ? ' · ability score improvement' : ''}`,
      entries: l.features.map((f) => ({ name: f.name, text: paragraphs(f.text) })),
    }));
}

function traitSection(
  heading: string,
  traits: readonly { name: string; text: string }[],
): RecordSection[] {
  return traits.length
    ? [{ heading, entries: traits.map((t) => ({ name: t.name, text: paragraphs(t.text) })) }]
    : [];
}

function features(heading: string, list: readonly Feature[], intro?: string): RecordSection[] {
  if (list.length === 0) return [];
  return [
    {
      heading,
      ...(intro ? { intro } : {}),
      entries: list.map((f) => {
        const uses = usesText(f);
        return {
          name: uses ? `${f.displayName} (${uses})` : f.displayName,
          text: paragraphs(f.text),
        };
      }),
    },
  ];
}

function monsterSheet(d: MonsterData): RecordSheet {
  const senses = `${d.senses || ''}${
    d.passivePerception !== undefined && !/passive/i.test(d.senses)
      ? `${d.senses ? '; ' : ''}Passive Perception ${d.passivePerception}`
      : ''
  }`;
  const immunities = [
    ...(d.damageImmunities.length ? [d.damageImmunities.join('; ')] : []),
    ...(d.conditionImmunities.length ? [d.conditionImmunities.join(', ')] : []),
  ].join('; ');
  return {
    kind: `${d.size ? SIZE_NAMES[d.size] : 'Unknown size'} ${capitalize(d.type)}${d.subtype ? ` (${d.subtype})` : ''}${d.alignment ? `, ${d.alignment}` : ''}`,
    facts: [
      { label: 'AC', value: d.ac ? `${d.ac.value}${d.ac.note ? ` (${d.ac.note})` : ''}` : '—' },
      { label: 'Initiative', value: signed(initiativeBonus(d)) },
      {
        label: 'HP',
        value: d.hp ? `${d.hp.average}${d.hp.formula ? ` (${d.hp.formula})` : ''}` : '—',
      },
      { label: 'Speed', value: speedText(d) },
    ],
    abilities: ABILITIES.map(([key, name]) => {
      const mod = abilityModifier(d.abilities[key]);
      return { name, score: d.abilities[key], mod: signed(mod), save: signed(d.saves[key] ?? mod) };
    }),
    details: [
      ...fact(
        'Skills',
        Object.entries(d.skills)
          .map(([k, v]) => `${capitalize(k)} ${signed(v)}`)
          .join(', '),
      ),
      ...fact('Vulnerabilities', d.damageVulnerabilities.join('; ')),
      ...fact('Resistances', d.damageResistances.join('; ')),
      ...fact('Immunities', immunities),
      { label: 'Senses', value: senses || '—' },
      { label: 'Languages', value: d.languages || '—' },
      { label: 'CR', value: crText(d) },
    ],
    text: [],
    sections: [
      ...features('Traits', d.traits),
      ...features('Actions', d.actions),
      ...features('Bonus actions', d.bonusActions),
      ...features('Reactions', d.reactions),
      ...features(
        'Legendary actions',
        d.legendary.actions,
        d.legendary.header ??
          (d.legendary.perTurn ? `Legendary Action Uses: ${d.legendary.perTurn}.` : undefined),
      ),
      ...features('Lair actions', d.lair),
      ...(d.description
        ? [{ heading: 'Description', entries: [{ name: '', text: paragraphs(d.description) }] }]
        : []),
    ],
  };
}
