import { vi } from 'vitest';
import type { CompendiumRow } from '@trifold/api';
import { CompendiumRecord } from '@trifold/schema';

/**
 * What the guided builders' and Level up's tests share: SRD-text records as the snapshot holds
 * them, each read through the schema so that a change to it fails here, and the compendium the
 * tests read them from. The books, their choices and every text marked as made up are made up.
 */

/** A record through the schema, with the header every fixture shares. */
export function record(raw: Record<string, unknown>): CompendiumRecord {
  return CompendiumRecord.parse({ schemaVersion: 1, tags: [], ...raw });
}

const srd2024 = { sourceId: 'srd-2024', edition: '2024' };
const srd2014 = { sourceId: 'srd-2014', edition: '2014' };

const feature = (name: string, text: string) => ({
  name,
  text,
  optional: false,
  rolls: [],
  modifiers: [],
});
const opt = (name: string, text: string) => ({ ...feature(name, text), optional: true });
const trait = (name: string, text: string, category?: string) => ({
  name,
  text,
  ...(category ? { category } : {}),
  rolls: [],
  modifiers: [],
});

/** A spell on the Cleric list, with only what the builders read: its level and its list. */
const clericSpell = (
  header: { sourceId: string; edition: string },
  id: string,
  name: string,
  level: number,
  more: { school?: string; text?: string } = {},
) =>
  record({
    ...header,
    id,
    kind: 'spell',
    key: name.toLowerCase(),
    name,
    displayName: name,
    data: {
      level,
      school: more.school ?? '',
      ritual: false,
      time: '',
      range: '',
      components: '',
      duration: '',
      classes: ['Cleric'],
      text: more.text ?? '',
      rolls: [],
      modifiers: [],
      extra: {},
    },
  });

/** What the 2024 builder's tests build from: a class, a background, a species, feats and spells. */
export const builderRecords: CompendiumRecord[] = [
  record({
    ...srd2024,
    id: 'c1',
    kind: 'class',
    key: 'cleric',
    name: 'Cleric',
    displayName: 'Cleric',
    data: {
      hd: 8,
      proficiency: 'Wisdom, Charisma, History, Insight, Medicine, Persuasion, Religion',
      numSkills: 2,
      armor: 'Light and Medium armor and Shields',
      weapons: 'Simple weapons',
      levels: [
        {
          level: 1,
          scoreImprovement: false,
          features: [
            feature('Spellcasting', 'You can cast Cleric spells.'),
            feature(
              'Divine Order',
              [
                'Choose a sacred role.',
                '**Protector.** Trained for battle.',
                '**Thaumaturge.** One extra cantrip.',
              ].join('\n\n'),
            ),
          ],
          counters: [],
        },
      ],
      extra: {
        casterType: ['FULL'],
        primaryAbility: ['Wisdom'],
        equipment: ['A: Mace, 7 GP', 'B: 110 GP'],
        'table:Cantrips': Array(20).fill('1'),
        'table:Prepared Spells': Array(20).fill('1'),
      },
    },
  }),
  record({
    ...srd2024,
    id: 'b1',
    kind: 'background',
    key: 'sage',
    name: 'Sage',
    displayName: 'Sage',
    data: {
      traits: [
        trait('Ability Scores', 'Constitution, Intelligence, Wisdom', 'ability_score'),
        trait('Feat', 'Magic Initiate (Wizard)', 'feat'),
        trait('Skill Proficiencies', 'Arcana and History', 'skill_proficiency'),
      ],
      modifiers: [],
      extra: {},
    },
  }),
  record({
    ...srd2024,
    id: 's1',
    kind: 'species',
    key: 'dwarf',
    name: 'Dwarf',
    displayName: 'Dwarf',
    data: {
      size: 'Medium (about 4–5 feet tall)',
      speed: '30 feet',
      spells: [],
      traits: [trait('Darkvision', 'You see in the dark.')],
      extra: {},
    },
  }),
  record({
    ...srd2024,
    id: 'f1',
    kind: 'feat',
    key: 'magic initiate',
    name: 'Magic Initiate',
    displayName: 'Magic Initiate',
    data: { text: 'You learn two cantrips.', rolls: [], modifiers: [], extra: {} },
  }),
  clericSpell(srd2024, 'sp1', 'Light', 0, { school: 'Evocation' }),
  clericSpell(srd2024, 'sp2', 'Sacred Flame', 0, { school: 'Evocation' }),
  clericSpell(srd2024, 'sp3', 'Bless', 1, { school: 'Evocation' }),
  clericSpell(srd2024, 'sp4', 'Fireball', 3, { school: 'Evocation' }),
  record({
    ...srd2014,
    id: 'lb1',
    kind: 'background',
    key: 'acolyte',
    name: 'Acolyte',
    displayName: 'Acolyte',
    data: {
      proficiency: 'Insight, Religion',
      traits: [
        trait('Shelter of the Faithful', 'The faithful give you shelter.', 'feature'),
        trait('Skill Proficiencies', 'Insight, Religion', 'skill_proficiency'),
      ],
      modifiers: [],
      extra: {},
    },
  }),
  record({
    ...srd2014,
    id: 'ls1',
    kind: 'species',
    key: 'halfling',
    name: 'Halfling',
    displayName: 'Halfling',
    data: {
      spells: [],
      traits: [
        trait('Speed', 'Your base walking speed is 25 feet.'),
        trait('Size', 'Your size is Small.'),
        trait('Lucky', 'Reroll a 1.'),
      ],
      extra: {},
    },
  }),
  record({
    ...srd2024,
    id: 'f2',
    kind: 'feat',
    key: 'alert',
    name: 'Alert',
    displayName: 'Alert',
    data: { text: 'A bonus to Initiative.', rolls: [], modifiers: [], extra: {} },
  }),
];

/** What the 2014 builder's tests build from, on SRD 5.1 records: a class and its domain, a race and its subrace, a background and spells. */
export const builderRecords2014: CompendiumRecord[] = [
  record({
    ...srd2014,
    id: 'c1',
    kind: 'class',
    key: 'cleric',
    name: 'Cleric',
    displayName: 'Cleric',
    data: {
      hd: 8,
      proficiency: 'Wisdom, Charisma, History, Insight, Medicine, Persuasion, Religion',
      numSkills: 2,
      armor: 'Light armor, medium armor, shields',
      weapons: 'All simple weapons',
      levels: [
        {
          level: 1,
          scoreImprovement: false,
          features: [
            feature('Spellcasting', 'You can cast cleric spells.'),
            feature('Divine Domain', 'Choose one domain related to your deity.'),
          ],
          counters: [],
        },
      ],
      extra: {
        casterType: ['FULL'],
        equipmentChoices: ['(a) a mace or (b) a warhammer', 'A shield and a holy symbol'],
        'table:Cantrips Known': Array(20).fill('3'),
      },
    },
  }),
  record({
    ...srd2014,
    id: 'c2',
    kind: 'class',
    key: 'life domain',
    name: 'Life Domain',
    displayName: 'Life Domain',
    data: {
      levels: [
        {
          level: 1,
          scoreImprovement: false,
          features: [feature('Disciple of Life', 'Your healing spells are more effective.')],
          counters: [],
        },
      ],
      extra: { subclassOf: ['Cleric'] },
    },
  }),
  record({
    ...srd2014,
    id: 's1',
    kind: 'species',
    key: 'dwarf',
    name: 'Dwarf',
    displayName: 'Dwarf',
    data: {
      spells: [],
      traits: [
        trait('Ability Score Increase', 'Your Constitution score increases by 2.'),
        trait('Speed', 'Your base walking speed is 25 feet.'),
        trait('Size', 'Your size is Medium.'),
        trait('Languages', 'You can speak, read, and write Common and Dwarvish.'),
        trait('Darkvision', 'You can see in dim light within 60 feet.'),
      ],
      extra: {},
    },
  }),
  record({
    ...srd2014,
    id: 's2',
    kind: 'species',
    key: 'hill dwarf',
    name: 'Hill Dwarf',
    displayName: 'Hill Dwarf',
    data: {
      spells: [],
      traits: [
        trait('Ability Score Increase', 'Your Wisdom score increases by 1.'),
        trait('Dwarven Toughness', 'Your hit point maximum increases by 1.'),
      ],
      extra: { subspeciesOf: ['dwarf'] },
    },
  }),
  record({
    ...srd2014,
    id: 'b1',
    kind: 'background',
    key: 'acolyte',
    name: 'Acolyte',
    displayName: 'Acolyte',
    data: {
      traits: [
        trait('Skill Proficiencies', 'Insight, Religion', 'skill_proficiency'),
        trait('Equipment', 'A holy symbol, vestments, and a pouch containing 15 gp', 'equipment'),
        trait('Shelter of the Faithful', 'You command the respect of your faith.', 'feature'),
      ],
      extra: {},
    },
  }),
  clericSpell(srd2014, 'p1', 'Sacred Flame', 0, { text: 'Flame-like radiance.' }),
  clericSpell(srd2014, 'p2', 'Bless', 1, { text: 'You bless creatures.' }),
];

/** What Level up's tests level from: a class with a subclass level and an ASI level, its subclass, and two feats. */
export const levelUpRecords: CompendiumRecord[] = [
  record({
    ...srd2024,
    id: 'c1',
    kind: 'class',
    key: 'fighter',
    name: 'Fighter',
    displayName: 'Fighter',
    data: {
      hd: 10,
      proficiency: 'Strength, Constitution, Athletics, Perception',
      numSkills: 2,
      levels: [
        {
          level: 3,
          scoreImprovement: false,
          features: [feature('Fighter Subclass', 'You gain a Fighter subclass.')],
          counters: [],
        },
        {
          level: 4,
          scoreImprovement: true,
          features: [feature('Ability Score Improvement', 'You gain the ASI feat.')],
          counters: [],
        },
      ],
      extra: { casterType: ['NONE'], primaryAbility: ['Strength'], equipment: [] },
    },
  }),
  record({
    ...srd2024,
    id: 'c2',
    kind: 'class',
    key: 'champion',
    name: 'Champion',
    displayName: 'Champion',
    data: {
      levels: [
        {
          level: 3,
          scoreImprovement: false,
          features: [feature('Improved Critical', 'A Critical Hit on a 19 or 20.')],
          counters: [],
        },
      ],
      extra: { subclassOf: ['Fighter'] },
    },
  }),
  record({
    ...srd2024,
    id: 'f1',
    kind: 'feat',
    key: 'alert',
    name: 'Alert',
    displayName: 'Alert',
    data: { text: 'You gain a bonus to Initiative.', rolls: [], modifiers: [], extra: {} },
  }),
  record({
    ...srd2024,
    id: 'f2',
    kind: 'feat',
    key: 'grappler',
    name: 'Grappler',
    displayName: 'Grappler',
    data: {
      prerequisite: 'Level 4+, Strength or Dexterity 13+',
      text: 'Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.',
      rolls: [],
      modifiers: [],
      extra: {},
    },
  }),
];

/**
 * A Fighter from an imported book, written the XML way (ADR 0085, DATA-FORMATS.md §2.12): its
 * own features under a level prefix, a choice with two options, and a counter. The book, the
 * choice and every text are made up.
 */
export const bookFighter: CompendiumRecord = record({
  sourceId: 'xml-1',
  sourceBook: 'Test Book',
  edition: '2024',
  id: 'x1',
  kind: 'class',
  key: 'fighter',
  name: 'Fighter [5.5e]',
  displayName: 'Fighter',
  data: {
    hd: 10,
    proficiency: 'Strength, Constitution, Athletics, Perception',
    numSkills: 2,
    levels: [
      {
        level: 1,
        scoreImprovement: false,
        features: [feature('Level 1: Second Wind', 'Heal yourself.')],
        counters: [],
      },
      {
        level: 2,
        scoreImprovement: false,
        features: [
          feature('Level 2: Action Surge', 'One more action.'),
          feature('Level 2: Stance', 'Pick a stance.'),
          opt('Level 2: Stance: Guarded', 'Stand firm.'),
          opt('Level 2: Stance: Bold', 'Press on.'),
        ],
        counters: [{ name: 'Action Surge', value: 1, reset: 'S' }],
      },
      {
        level: 3,
        scoreImprovement: false,
        features: [feature('Level 3: Fighter Subclass', 'Choose a subclass.')],
        counters: [],
      },
    ],
    extra: {},
  },
});

/**
 * A class from an imported book, written the XML way, whose own slot table casts at a third of
 * the rate (read as a half caster, though its table is not the SRD's): two 1st-level slots at
 * 3rd level, three at 4th, and a 2nd-level pair from 7th. The class and its text are made up.
 */
export const bookLamplighter: CompendiumRecord = record({
  sourceId: 'xml-1',
  sourceBook: 'Test Book',
  edition: '2024',
  id: 'x2',
  kind: 'class',
  key: 'lamplighter',
  name: 'Lamplighter [5.5e]',
  displayName: 'Lamplighter',
  data: {
    hd: 8,
    proficiency: 'Wisdom, Charisma, Insight, Medicine',
    numSkills: 2,
    levels: [
      {
        level: 1,
        scoreImprovement: false,
        features: [feature('Level 1: Wick', 'Light a small flame.')],
        counters: [],
      },
      {
        level: 3,
        scoreImprovement: false,
        features: [feature('Level 3: Spellcasting', 'You cast spells.')],
        counters: [],
        slots: { values: [0, 2], optional: false },
      },
      {
        level: 4,
        scoreImprovement: false,
        features: [],
        counters: [],
        slots: { values: [0, 3], optional: false },
      },
      {
        level: 7,
        scoreImprovement: false,
        features: [],
        counters: [],
        slots: { values: [0, 4, 2], optional: false },
      },
    ],
    extra: { primaryAbility: ['Wisdom'] },
  },
});

/** A 2024 SRD class with a hit die and a primary ability and nothing else, to multiclass into. */
export function plainClass(
  id: string,
  key: string,
  name: string,
  hd: number,
  primary: string,
): CompendiumRecord {
  return record({
    ...srd2024,
    id,
    kind: 'class',
    key,
    name,
    displayName: name,
    data: {
      hd,
      proficiency: 'Dexterity, Intelligence, Acrobatics, Stealth',
      numSkills: 2,
      levels: [],
      extra: { casterType: ['NONE'], primaryAbility: [primary], equipment: [] },
    },
  });
}

/** A 2024 SRD martial weapon with these property codes. */
export function weaponRecord(id: string, name: string, properties: string[]): CompendiumRecord {
  return record({
    ...srd2024,
    id,
    kind: 'item',
    key: name.toLowerCase(),
    name,
    displayName: name,
    data: {
      typeCode: 'M',
      magic: false,
      stealthDisadvantage: false,
      dmg1: '1d8',
      properties,
      text: '',
      rolls: [],
      modifiers: [],
      extra: {},
    },
  });
}

/** The record with more in its `extra` (a class table's column, say). */
export function withExtra(r: CompendiumRecord, extra: Record<string, string[]>): CompendiumRecord {
  return record({ ...r, data: { ...r.data, extra: { ...r.data.extra, ...extra } } });
}

const rowOf = (r: CompendiumRecord): CompendiumRow => ({
  id: r.id,
  kind: r.kind,
  key: r.key,
  name: r.name,
  displayName: r.displayName,
  sourceId: r.sourceId,
  sourceName: r.sourceId,
  edition: r.edition,
  editions: [r.edition],
  otherVersions: [],
  cr: null,
  type: null,
  size: null,
  environment: null,
  isNpc: false,
  level: r.kind === 'spell' ? r.data.level : null,
  typeCode: r.kind === 'item' ? r.data.typeCode : null,
  rarity: null,
});

/**
 * Has `window.trifold.compendium` search and get these records, as main answers: by kind, and
 * by source or edition when asked, every match in one page. The records are read at each call,
 * so a test may change what is shown after this is set.
 */
export function mockCompendium(shown: () => readonly CompendiumRecord[]): void {
  vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => {
    const rows = shown()
      .filter(
        (r) =>
          r.kind === q.kind &&
          (!q.sourceIds || q.sourceIds.includes(r.sourceId)) &&
          (!q.edition || q.edition === 'all' || r.edition === q.edition),
      )
      .map(rowOf);
    return { rows, total: rows.length, tookMs: 0 };
  });
  vi.mocked(window.trifold.compendium.get).mockImplementation(
    async (id) => shown().find((r) => r.id === id) ?? null,
  );
}
