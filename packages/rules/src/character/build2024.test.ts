import { describe, expect, it } from 'vitest';
import type { BackgroundRecord, ClassRecord, FeatRecord, SpeciesRecord } from '@trifold/schema';
import {
  equipmentOptions,
  featCategory,
  fixedHitPointsPerLevel,
  hitPointsAtFirstLevel,
  pointBuySpent,
  readBackground,
  readLegacyBackground,
  readLegacySpecies,
  readSpecies,
  rollAbilityScore,
  spellCounts,
  spellOnClassList,
  STANDARD_ARRAY,
  withBackgroundIncrease,
} from './build2024';
import { classSlots, maxSpellLevel, readClass, spellSlots, splitList } from './definitions';

const header = { schemaVersion: 1, id: 'x', sourceId: 'srd-2024', edition: '2024', tags: [] };

/** A class as the SRD snapshot writes it (#108), with SRD text. */
const wizard = {
  ...header,
  kind: 'class',
  key: 'wizard',
  name: 'Wizard',
  displayName: 'Wizard',
  data: {
    hd: 6,
    proficiency:
      'Intelligence, Wisdom, Arcana, History, Insight, Investigation, Medicine, Nature, Religion',
    numSkills: 2,
    weapons: 'Simple weapons',
    levels: [
      {
        level: 1,
        scoreImprovement: false,
        features: [
          {
            name: 'Spellcasting',
            text: 'You have learned to cast spells.',
            optional: false,
            rolls: [],
            modifiers: [],
          },
        ],
        counters: [],
      },
      {
        level: 3,
        scoreImprovement: false,
        features: [
          {
            name: 'Wizard Subclass',
            text: 'You gain a Wizard subclass of your choice.',
            optional: false,
            rolls: [],
            modifiers: [],
          },
        ],
        counters: [],
      },
      { level: 4, scoreImprovement: true, features: [], counters: [] },
      { level: 8, scoreImprovement: true, features: [], counters: [] },
    ],
    extra: {
      casterType: ['FULL'],
      equipment: [
        'A: 2 Daggers, Arcane Focus (Quarterstaff), Robe, Spellbook, Scholar’s Pack, and 5 GP',
        'B: 55 GP',
      ],
      primaryAbility: ['Intelligence'],
      'table:Cantrips': [
        '3',
        '3',
        '3',
        '4',
        '4',
        '4',
        '4',
        '4',
        '4',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
        '5',
      ],
    },
  },
} as unknown as ClassRecord;

const warlock = {
  ...wizard,
  key: 'warlock',
  displayName: 'Warlock',
  data: {
    ...wizard.data,
    hd: 8,
    extra: {
      casterType: ['PACT'],
      'table:Spell Slots': ['1', '2', '2', '2', '2'],
      'table:Slot Level': ['1st', '1st', '2nd', '2nd', '3rd'],
    },
  },
} as unknown as ClassRecord;

const acolyte = {
  ...header,
  kind: 'background',
  key: 'acolyte',
  name: 'Acolyte',
  displayName: 'Acolyte',
  data: {
    proficiency: 'Insight and Religion',
    traits: [
      {
        name: 'Ability Scores',
        text: 'Intelligence, Wisdom, Charisma',
        category: 'ability_score',
        rolls: [],
        modifiers: [],
      },
      {
        name: 'Equipment',
        text: '*Choose A or B:* (A) Holy Symbol, Robe, 8 GP; or (B) 50 GP',
        category: 'equipment',
        rolls: [],
        modifiers: [],
      },
      { name: 'Feat', text: 'Magic Initiate (Cleric)', category: 'feat', rolls: [], modifiers: [] },
      {
        name: 'Skill Proficiencies',
        text: 'Insight and Religion',
        category: 'skill_proficiency',
        rolls: [],
        modifiers: [],
      },
      {
        name: 'Tool Proficiency',
        text: 'Calligrapher’s Supplies',
        category: 'tool_proficiency',
        rolls: [],
        modifiers: [],
      },
    ],
    modifiers: [],
    extra: {},
  },
} as unknown as BackgroundRecord;

const human = {
  ...header,
  kind: 'species',
  key: 'human',
  name: 'Human',
  displayName: 'Human',
  data: {
    size: 'Medium (about 4–7 feet tall) or Small (about 2–4 feet tall), chosen when you select this species',
    speed: '30 feet',
    spells: [],
    traits: [
      { name: 'Size', text: 'Medium or Small', category: 'size', rolls: [], modifiers: [] },
      { name: 'Speed', text: '30 feet', category: 'speed', rolls: [], modifiers: [] },
      {
        name: 'Resourceful',
        text: 'You gain Heroic Inspiration whenever you finish a Long Rest.',
        rolls: [],
        modifiers: [],
      },
    ],
    extra: {},
  },
} as unknown as SpeciesRecord;

describe('the builder’s readings of SRD records (docs/BUILDER.md)', () => {
  it('reads the casting ability a record names, by full name or three letters', () => {
    const named = (spellAbility: string | undefined) =>
      readClass({ ...wizard, data: { ...wizard.data, spellAbility } } as ClassRecord)!
        .castingAbility;
    expect(named('Wisdom')).toBe('wis');
    expect(named(' cha ')).toBe('cha');
    expect(named('Luck')).toBeUndefined();
    expect(named(undefined)).toBeUndefined();
  });

  it('reads a class: saves, skill choice, equipment, caster type, subclass and ASI levels', () => {
    const c = readClass(wizard)!;
    expect(c).toMatchObject({
      name: 'Wizard',
      hitDie: 6,
      saves: ['int', 'wis'],
      skills: {
        choose: 2,
        from: ['Arcana', 'History', 'Insight', 'Investigation', 'Medicine', 'Nature', 'Religion'],
      },
      weapons: 'Simple weapons',
      armor: '',
      casterType: 'FULL',
      subclassLevel: 3,
      asiLevels: [4, 8],
      primaryAbility: 'Intelligence',
    });
    expect(c.equipment).toHaveLength(2);
    expect(c.column('Cantrips', 1)).toBe('3');
    expect(c.column('Cantrips', 10)).toBe('5');
    expect(c.column('Rages', 1)).toBe('');
    expect(c.features(1).map((f) => f.name)).toEqual(['Spellcasting']);
  });

  it('leaves a class without core traits, or a subclass, to the sheet', () => {
    expect(
      readClass({ ...wizard, data: { ...wizard.data, numSkills: undefined } } as ClassRecord),
    ).toBeNull();
    expect(
      readClass({
        ...wizard,
        data: { ...wizard.data, extra: { subclassOf: ['Wizard'] } },
      } as unknown as ClassRecord),
    ).toBeNull();
    const bard = readClass({
      ...wizard,
      data: {
        ...wizard.data,
        proficiency: 'Charisma, Dexterity',
        numSkills: 3,
        extra: { anySkills: ['true'] },
      },
    } as unknown as ClassRecord)!;
    expect(bard.skills).toEqual({ choose: 3, from: 'any' });
    expect(bard.saves).toEqual(['cha', 'dex']);
  });

  it('reads a background: its three abilities, feat, skills, tool and equipment', () => {
    expect(readBackground(acolyte)).toEqual({
      key: 'acolyte',
      name: 'Acolyte',
      abilities: ['int', 'wis', 'cha'],
      feat: 'Magic Initiate (Cleric)',
      featName: 'Magic Initiate',
      skills: ['Insight', 'Religion'],
      tool: 'Calligrapher’s Supplies',
      equipment: ['A: Holy Symbol, Robe, 8 GP', 'B: 50 GP'],
    });
    const bare = {
      ...acolyte,
      data: { ...acolyte.data, traits: [] },
    } as unknown as BackgroundRecord;
    expect(readBackground(bare)).toBeNull();
  });

  it('reads a species: its sizes, speed and traits', () => {
    expect(readSpecies(human)).toEqual({
      key: 'human',
      name: 'Human',
      sizes: ['Small', 'Medium'],
      speed: 30,
      traits: [
        {
          name: 'Resourceful',
          text: 'You gain Heroic Inspiration whenever you finish a Long Rest.',
        },
      ],
    });
  });

  it('sorts feats by their prerequisite', () => {
    const feat = (prerequisite?: string) =>
      ({ data: { ...(prerequisite ? { prerequisite } : {}) } }) as Pick<FeatRecord, 'data'>;
    expect(featCategory(feat())).toBe('origin');
    expect(featCategory(feat('Fighting Style Feature'))).toBe('fightingStyle');
    expect(featCategory(feat('Level 19+'))).toBe('epicBoon');
    expect(featCategory(feat('Level 4+, Strength or Dexterity 13+'))).toBe('general');
  });

  it('reads lists, equipment options and gold', () => {
    expect(splitList('Light, Medium, and Heavy armor')).toEqual(['Light', 'Medium', 'Heavy armor']);
    expect(
      equipmentOptions('Choose A or B: (A) Greataxe, 4 Handaxes, and 15 GP; or (B) 75 GP'),
    ).toEqual(['A: Greataxe, 4 Handaxes, and 15 GP', 'B: 75 GP']);
    expect(equipmentOptions('Herbalism Kit')).toEqual(['Herbalism Kit']);
  });
});

describe('the builder’s rules arithmetic', () => {
  it('costs point buy, and refuses a score outside 8–15', () => {
    expect(pointBuySpent([15, 15, 15, 8, 8, 8])).toBe(27);
    expect(pointBuySpent([13, 13, 13, 12, 12, 12])).toBe(27);
    expect(pointBuySpent([16, 8, 8, 8, 8, 8])).toBeNull();
    expect([...STANDARD_ARRAY].sort((a, b) => b - a)).toEqual([15, 14, 13, 12, 10, 8]);
  });

  it('rolls 4d6 and drops the lowest', () => {
    const dice = [3, 6, 1, 5];
    expect(rollAbilityScore(() => dice.shift()!)).toEqual({ score: 14, dice: [3, 6, 1, 5] });
  });

  it('adds the background increase, two ways, never above 20', () => {
    const base = { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 19 };
    expect(withBackgroundIncrease(base, { plus2: 'int', plus1: 'wis' })).toMatchObject({
      int: 17,
      wis: 13,
    });
    expect(withBackgroundIncrease(base, { all: ['int', 'wis', 'cha'] })).toMatchObject({
      int: 16,
      wis: 13,
      cha: 20,
    });
  });

  it('works out hit points', () => {
    expect(hitPointsAtFirstLevel(6, 2)).toBe(8);
    expect(hitPointsAtFirstLevel(6, -9)).toBe(1);
    expect(fixedHitPointsPerLevel(10, 1)).toBe(7);
    expect(fixedHitPointsPerLevel(6, 0)).toBe(4);
  });

  it('reads cantrip and prepared counts and the highest spell level', () => {
    const wiz = readClass(wizard)!;
    expect(spellCounts(wiz, 1)).toEqual({ cantrips: 3, prepared: 0 });
    expect(spellCounts(wiz, 10).cantrips).toBe(5);
    expect(maxSpellLevel(wiz, 1)).toBe(1);
    expect(maxSpellLevel(wiz, 5)).toBe(3);
    expect(maxSpellLevel({ ...wiz, casterType: 'NONE' }, 5)).toBe(0);
  });

  it('gives a class’s own slots by edition', () => {
    const half = { casterType: 'HALF' as const, column: () => '' };
    expect(classSlots(half, 1, '2024')).toEqual([2]);
    expect(classSlots(half, 1, '2014')).toEqual([]);
    expect(classSlots(half, 5, '2014')).toEqual(classSlots(half, 5, '2024'));
    expect(maxSpellLevel(half, 1, '2014')).toBe(0);
    expect(maxSpellLevel(half, 1, '2024')).toBe(1);
  });

  it('gives spell slots by caster type', () => {
    const wiz = readClass(wizard)!;
    expect(spellSlots(wiz, 1)).toEqual([2]);
    expect(spellSlots(wiz, 5)).toEqual([4, 3, 2]);
    expect(spellSlots(wiz, 20)).toEqual([4, 3, 3, 3, 3, 2, 2, 1, 1]);
    expect(spellSlots({ ...wiz, casterType: 'HALF' }, 1)).toEqual([2]);
    expect(spellSlots({ ...wiz, casterType: 'HALF' }, 9)).toEqual([4, 3, 2]);
    expect(spellSlots({ ...wiz, casterType: 'NONE' }, 9)).toEqual([]);
    const pact = readClass(warlock)!;
    expect(spellSlots(pact, 1)).toEqual([1]);
    expect(spellSlots(pact, 5)).toEqual([0, 0, 2]);
  });

  it('gives a pact class with no Slot Level column the usual steps: half its level, to 5th', () => {
    const pact = readClass(warlock)!;
    const bare = {
      ...pact,
      column: (name: string, l: number) => (name === 'Slot Level' ? '' : pact.column(name, l)),
    };
    expect(spellSlots(bare, 1)).toEqual([1]);
    expect(spellSlots(bare, 3)).toEqual([0, 2]);
    expect(spellSlots(bare, 5)).toEqual([0, 0, 2]);
    // No count, no slots.
    expect(spellSlots({ ...pact, column: () => '' }, 5)).toEqual([]);
  });
});

describe('legacy (SRD 5.1) options, used the 2024 way (docs/BUILDER.md)', () => {
  const old = { schemaVersion: 1, id: 'y', sourceId: 'srd-2014', edition: '2014', tags: [] };
  const trait = (name: string, text: string, category?: string) => ({
    name,
    text,
    ...(category ? { category } : {}),
    rolls: [],
    modifiers: [],
  });

  it('reads an older background: skills, equipment and its feature, no abilities or feat', () => {
    const acolyte = {
      ...old,
      kind: 'background',
      key: 'acolyte',
      name: 'Acolyte',
      displayName: 'Acolyte',
      data: {
        proficiency: 'Insight, Religion',
        traits: [
          trait('Equipment', 'A holy symbol, a prayer book and 15 gp', 'equipment'),
          trait('Shelter of the Faithful', 'You command the respect of the faithful.', 'feature'),
          trait('Skill Proficiencies', 'Insight, Religion', 'skill_proficiency'),
        ],
        modifiers: [],
        extra: {},
      },
    } as unknown as BackgroundRecord;
    expect(readLegacyBackground(acolyte)).toEqual({
      key: 'acolyte',
      name: 'Acolyte',
      abilities: [],
      feat: '',
      featName: '',
      skills: ['Insight', 'Religion'],
      tool: '',
      equipment: ['A holy symbol, a prayer book and 15 gp'],
      legacy: true,
      features: [
        { name: 'Shelter of the Faithful', text: 'You command the respect of the faithful.' },
      ],
    });
  });

  it('reads an older species from its traits, without its ability score increase; a subrace is left out', () => {
    const species = (key: string, traits: unknown[]) =>
      ({
        ...old,
        kind: 'species',
        key,
        name: key,
        displayName: key,
        data: { spells: [], traits, extra: {} },
      }) as unknown as SpeciesRecord;
    const dwarf = species('Dwarf', [
      trait('Description', 'Bold and hardy.', 'description'),
      trait('Ability Score Increase', 'Your Constitution score increases by 2.'),
      trait('Speed', 'Your base walking speed is 25 feet.'),
      trait('Size', 'Your size is Medium.'),
      trait('Darkvision', 'You can see in dim light within 60 feet.'),
    ]);
    expect(readLegacySpecies(dwarf)).toEqual({
      key: 'Dwarf',
      name: 'Dwarf',
      sizes: ['Medium'],
      speed: 25,
      traits: [{ name: 'Darkvision', text: 'You can see in dim light within 60 feet.' }],
      legacy: true,
    });
    const halfling = species('Halfling', [
      trait('Speed', 'Your base walking speed is 25 feet.'),
      trait('Size', 'Your size is Small.'),
    ]);
    expect(readLegacySpecies(halfling)?.sizes).toEqual(['Small']);
    expect(
      readLegacySpecies(
        species('Hill Dwarf', [
          trait('Dwarven Toughness', 'Your hit point maximum increases by 1.'),
        ]),
      ),
    ).toBeNull();
  });
});

describe('a book’s backgrounds, species and spells (ADR 0086, DATA-FORMATS.md §2.7, §2.11, §2.13)', () => {
  const book = { schemaVersion: 1, id: 'b', sourceId: 'xml-1', edition: '2024', tags: [] };
  const t = (name: string, text = '') => ({ name, text, rolls: [], modifiers: [] });

  it('reads a background whose values are in its traits’ names', () => {
    const acolyte = {
      ...book,
      kind: 'background',
      key: 'acolyte',
      name: 'Acolyte [5.5e]',
      displayName: 'Acolyte',
      data: {
        proficiency: 'Insight, Religion',
        traits: [
          t('Description', 'Service in a temple.'),
          t(
            'Ability Scores: Intelligence, Wisdom, Charisma',
            'Increase one by 2 and another by 1.',
          ),
          t('Feat: Magic Initiate (Cleric)', 'You gain the following benefits.'),
          t('Tool Proficiency: Calligrapher’s Supplies', 'One tool.'),
          t(
            'Starting Equipment',
            'Choose A or B: (A) Calligrapher’s Supplies, Holy Symbol, 8 GP; or (B) 50 GP',
          ),
        ],
        modifiers: [],
        extra: {},
      },
    } as unknown as BackgroundRecord;
    expect(readBackground(acolyte)).toEqual({
      key: 'acolyte',
      name: 'Acolyte',
      abilities: ['int', 'wis', 'cha'],
      feat: 'Magic Initiate (Cleric)',
      featName: 'Magic Initiate',
      skills: ['Insight', 'Religion'],
      tool: 'Calligrapher’s Supplies',
      equipment: ['A: Calligrapher’s Supplies, Holy Symbol, 8 GP', 'B: 50 GP'],
    });
  });

  it('reads a species’ size code, or both sizes from its Size trait, and leaves out its type and story', () => {
    const species = (size: string, sizeText: string) =>
      ({
        ...book,
        kind: 'species',
        key: 'human',
        name: 'Human [5.5e]',
        displayName: 'Human',
        data: {
          size,
          speed: '30',
          spells: [],
          traits: [
            t('Description', 'Found throughout the multiverse.'),
            t('Creature Type', 'Humanoid'),
            ...(sizeText ? [t('Size', sizeText)] : []),
            t('Resourceful', 'You gain Heroic Inspiration whenever you finish a Long Rest.'),
          ],
          extra: {},
        },
      }) as unknown as SpeciesRecord;
    expect(
      readSpecies(species('M', 'Medium (about 4–7 feet tall) or Small (about 2–4 feet tall)')),
    ).toEqual({
      key: 'human',
      name: 'Human',
      sizes: ['Small', 'Medium'],
      speed: 30,
      traits: [
        {
          name: 'Resourceful',
          text: 'You gain Heroic Inspiration whenever you finish a Long Rest.',
        },
      ],
    });
    expect(readSpecies(species('S', '')).sizes).toEqual(['Small']);
    expect(readSpecies(species('M', '')).sizes).toEqual(['Medium']);
  });

  it('reads an older book race’s speed and size from its fields', () => {
    const dwarf = {
      ...book,
      edition: '2014',
      kind: 'species',
      key: 'dwarf',
      name: 'Dwarf',
      displayName: 'Dwarf',
      data: {
        size: 'M',
        speed: '25',
        ability: 'Con +2',
        spells: [],
        traits: [t('Darkvision', 'You can see in dim light within 60 feet.')],
        extra: {},
      },
    } as unknown as SpeciesRecord;
    expect(readLegacySpecies(dwarf)).toMatchObject({ sizes: ['Medium'], speed: 25, legacy: true });
  });

  it('puts a spell on a class’s list by a plain class entry only', () => {
    const spell = (classes: string[]) => ({ data: { classes } }) as never;
    expect(spellOnClassList(spell(['Cleric', 'Paladin']), 'Cleric')).toBe(true);
    expect(spellOnClassList(spell(['Cleric [5.5e]', 'School: Enchantment']), 'Cleric')).toBe(true);
    expect(spellOnClassList(spell(['Cleric [5.5e] (Life Domain)']), 'Cleric')).toBe(false);
    expect(spellOnClassList(spell(['School: Enchantment', 'Wizard [5.5e]']), 'Cleric')).toBe(false);
  });
});
