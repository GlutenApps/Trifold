import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CompendiumRecord } from '@trifold/schema';
import { equipmentOptions } from '@trifold/rules';
import { describe, expect, it } from 'vitest';
import {
  describesDocument,
  nameFromKey,
  normalizeClass,
  normalizeOpen5e,
  normalizeRulesets,
  rulesetDocument,
  savesFromCoreTraits,
  type Open5eContext,
  skillChoice,
  proficiencyLines,
  tableRows,
} from './normalize';
import type { O5eBase, O5eCondition, O5eKind, O5eRuleset } from './types';

const FIXTURE = join(__dirname, '..', '..', '..', '..', 'fixtures', 'open5e-sample.json');
const sample = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<O5eKind, O5eBase[]>;

const warnings: string[] = [];
const ctx2024: Open5eContext = {
  sourceId: 'srd-2024',
  edition: '2024',
  sourceBook: 'System Reference Document 5.2',
  warn: (m) => warnings.push(m),
};
const ctx2014: Open5eContext = {
  ...ctx2024,
  sourceId: 'srd-2014',
  edition: '2014',
  sourceBook: 'System Reference Document 5.1',
};

function get(kind: O5eKind, key: string, ctx = ctx2024) {
  const raw = sample[kind].find((r) => r.key === key);
  if (!raw) throw new Error(`${kind} ${key} missing from fixture`);
  return normalizeOpen5e(kind, raw, ctx);
}

describe('normalizeOpen5e', () => {
  it('produces schema-valid records for every kind in the fixture', () => {
    for (const kind of Object.keys(sample) as O5eKind[]) {
      for (const raw of sample[kind]) {
        const record = normalizeOpen5e(
          kind,
          raw,
          raw.document?.key === 'srd-2014' ? ctx2014 : ctx2024,
        );
        const parsed = CompendiumRecord.safeParse(record);
        expect(
          parsed.success,
          `${kind} ${raw.key}: ${JSON.stringify(parsed.error?.issues[0])}`,
        ).toBe(true);
      }
    }
    expect(warnings).toEqual([]);
  });

  it('maps a 2024 creature: header, core stats, features, structured attacks', () => {
    const dragon = get('creatures', 'srd-2024_adult-red-dragon');
    expect(dragon).toMatchObject({
      id: 'srd-2024:monster:srd-2024_adult-red-dragon',
      key: 'adult red dragon',
      displayName: 'Adult Red Dragon',
      sourceId: 'srd-2024',
      sourceBook: 'System Reference Document 5.2',
      edition: '2024',
    });
    if (dragon.kind !== 'monster') throw new Error('kind');
    const d = dragon.data;
    expect(d.size).toBe('H');
    expect(d.type).toBe('dragon');
    expect(d.ac).toEqual({ value: 19, note: 'natural armor' });
    expect(d.hp).toEqual({ average: 256, formula: '19d12+133' });
    expect(d.speeds).toMatchObject({ walk: 40, fly: 80, climb: 40 });
    expect(d.abilities).toEqual({ str: 27, dex: 10, con: 25, int: 16, wis: 13, cha: 23 });
    expect(d.saves).toMatchObject({ dex: 6, wis: 7 });
    expect(d.skills).toEqual({ Perception: 13, Stealth: 6 });
    expect(d.initiativeBonus).toBe(12);
    expect(d.senses).toBe('blindsight 60 ft., darkvision 120 ft.');
    expect(d.passivePerception).toBe(23);
    expect(d.cr).toBe('17');
    expect(d.xp).toBe(18000);
    expect(d.damageImmunities).toEqual(['fire']);

    const rend = d.actions.find((a) => a.name === 'Rend');
    expect(rend?.attacks[0]).toMatchObject({
      label: 'Rend',
      toHit: 14,
      damage: '1d10+8',
      damageType: 'slashing',
      reach: '10 ft',
    });
    expect(rend?.attacks[0]?.extraDamage).toEqual([{ damage: '2d4', damageType: 'fire' }]);
    const breath = d.actions.find((a) => a.name === 'Fire Breath');
    expect(breath?.recharge).toEqual({ min: 5, max: 6 });
    expect(breath?.saves[0]).toMatchObject({ ability: 'dex', halfOnSuccess: true });
    expect(d.legendary.perTurn).toBe(3);
    expect(d.legendary.actions.map((a) => a.name)).toEqual([
      'Commanding Presence',
      'Fiery Rays',
      'Pounce',
    ]);
    expect(d.traits[0]?.displayName).toBe('Legendary Resistance (3/Day, or 4/Day in Lair)');
  });

  it('maps a 2014 creature and trusts the text over a wrong structured damage type', () => {
    const dragon = get('creatures', 'srd_adult-red-dragon', ctx2014);
    if (dragon.kind !== 'monster') throw new Error('kind');
    expect(dragon.edition).toBe('2014');
    expect(dragon.data.environment).toEqual(['hills', 'mountain']);
    const bite = dragon.data.actions.find((a) => a.name === 'Bite');
    expect(bite?.attacks[0]).toMatchObject({ toHit: 14, damage: '2d10+8', damageType: 'piercing' });
    expect(bite?.attacks[0]?.extraDamage).toEqual([{ damage: '2d6', damageType: 'fire' }]);
    const wing = dragon.data.legendary.actions.find((a) => a.displayName === 'Wing Attack');
    expect(wing?.cost).toBe(2);
  });

  it('maps a spell with components, scaling rolls and higher-level text', () => {
    const fireball = get('spells', 'srd-2024_fireball');
    if (fireball.kind !== 'spell') throw new Error('kind');
    expect(fireball.data).toMatchObject({
      level: 3,
      school: 'EV',
      ritual: false,
      time: 'Action',
      range: '150 feet',
      components: 'V, S, M (a ball of bat guano and sulfur)',
      duration: 'instantaneous',
      classes: ['Sorcerer', 'Wizard'],
    });
    expect(fireball.data.rolls[0]).toMatchObject({ dice: '8d6', level: 3 });
    expect(fireball.data.rolls.some((r) => r.dice === '9d6' && r.level === 4)).toBe(true);
    expect(fireball.data.text).toContain('Using a Higher-Level Spell Slot.');
  });

  it('maps weapons, armor and potions', () => {
    const sword = get('items', 'srd-2024_longsword');
    if (sword.kind !== 'item') throw new Error('kind');
    expect(sword.data).toMatchObject({
      typeCode: 'M',
      magic: false,
      dmg1: '1d8',
      dmg2: '1d10',
      dmgType: 'S',
      weight: 3,
      value: 15,
    });
    expect(sword.data.properties).toEqual(['V', 'M']);
    // The 2024 mastery property, kept apart from the property codes, with what it does.
    expect(sword.data.extra['mastery']).toEqual(['Sap']);
    expect(sword.data.extra['masteryText']?.[0]).toMatch(/^If you hit a creature with this weapon/);

    const mail = get('items', 'srd-2024_chain-mail');
    if (mail.kind !== 'item') throw new Error('kind');
    expect(mail.data).toMatchObject({
      typeCode: 'HA',
      ac: 16,
      strength: 13,
      stealthDisadvantage: true,
    });

    const potion = get('items', 'srd-2024_potion-of-healing');
    if (potion.kind !== 'item') throw new Error('kind');
    expect(potion.data).toMatchObject({ typeCode: 'P', magic: true });
  });

  it('types the Dart and the 2014 Net as ranged, though only Thrown says they are thrown', () => {
    const thrown = (key: string, name: string, extra: string[] = []) =>
      normalizeOpen5e(
        'items',
        {
          key,
          name,
          document: { key: 'srd-2024' },
          category: { key: 'weapon' },
          weapon: {
            damage_dice: '1d4',
            properties: [...extra, 'Thrown'].map((p) => ({
              property: { name: p },
              ...(p === 'Thrown' ? { detail: 'Range 20/60' } : {}),
            })),
            is_martial: false,
          },
        } as unknown as O5eBase,
        ctx2024,
      );
    const dart = thrown('srd-2024_dart', 'Dart', ['Finesse']);
    const dagger = thrown('srd-2024_dagger', 'Dagger', ['Finesse', 'Light']);
    if (dart.kind !== 'item' || dagger.kind !== 'item') throw new Error('kind');
    expect(dart.data.typeCode).toBe('R');
    expect(dart.data.range).toBe('Range 20/60');
    expect(dagger.data.typeCode).toBe('M');
  });

  it('maps a condition to one record per document from its shared descriptions', () => {
    const raw = sample.conditions[0] as O5eCondition;
    expect(describesDocument(raw, 'srd-2024')).toBe(true);
    expect(describesDocument(raw, 'srd-2014')).toBe(true);
    expect(describesDocument(raw, 'a5e-ag')).toBe(false);
    const current = get('conditions', 'blinded');
    const legacy = get('conditions', 'blinded', ctx2014);
    if (current.kind !== 'condition' || legacy.kind !== 'condition') throw new Error('kind');
    expect(current.id).toBe('srd-2024:condition:blinded');
    expect(current.key).toBe('blinded');
    expect(current.edition).toBe('2024');
    expect(current.data.text).toContain('While you have the Blinded condition');
    expect(legacy.edition).toBe('2014');
    expect(legacy.data.text).toMatch(/^\* A blinded creature/);
    expect(legacy.data.text).not.toContain('\r');
    // A document without its own text falls back to the first description, with a warning.
    const before = warnings.length;
    const other = normalizeOpen5e('conditions', raw, { ...ctx2024, sourceId: 'a5e-ag' });
    if (other.kind !== 'condition') throw new Error('kind');
    expect(other.data.text).toBe(legacy.data.text);
    expect(warnings.slice(before)).toEqual([
      'condition blinded: no a5e-ag text; using the first description',
    ]);
  });

  it('maps feats, species, backgrounds and classes', () => {
    const feat = get('feats', 'srd-2024_ability-score-improvement');
    if (feat.kind !== 'feat') throw new Error('kind');
    expect(feat.data.prerequisite).toBe('Level 4+');
    expect(feat.data.text).toContain('Increase one ability score');

    const dragonborn = get('species', 'srd-2024_dragonborn');
    if (dragonborn.kind !== 'species') throw new Error('kind');
    expect(dragonborn.data.size).toMatch(/^Medium/);
    expect(dragonborn.data.traits.map((t) => t.name)).toContain('Breath Weapon');

    const acolyte = get('backgrounds', 'srd-2024_acolyte');
    if (acolyte.kind !== 'background') throw new Error('kind');
    expect(acolyte.data.traits.length).toBeGreaterThan(0);

    const wizard = get('classes', 'srd-2024_wizard');
    if (wizard.kind !== 'class') throw new Error('kind');
    expect(wizard.data.hd).toBe(6);
    // Saves, then the skill options, as a Lion's Den file writes them (docs/BUILDER.md).
    expect(wizard.data.proficiency).toBe(
      'Intelligence, Wisdom, Arcana, History, Insight, Investigation, Medicine, Nature, Religion',
    );
    expect(wizard.data.numSkills).toBe(2);
    expect(wizard.data.weapons).toBe('Simple weapons');
    expect(wizard.data.armor).toBeUndefined();
    expect(wizard.data.extra['equipment']).toEqual([
      'A: 2 Daggers, Arcane Focus (Quarterstaff), Robe, Spellbook, Scholar’s Pack, and 5 GP'.replace(
        '’',
        "'",
      ),
      'B: 55 GP',
    ]);
    expect(wizard.data.extra['primaryAbility']).toEqual(['Intelligence']);
    // A table column, filled forward between the levels the source lists.
    const cantrips = wizard.data.extra['table:Cantrips'] ?? [];
    expect(cantrips).toHaveLength(20);
    expect(cantrips[0]).toBe('3');
    expect(cantrips[9]).toBe('5');
    expect(wizard.data.levels.map((l) => l.level)).toEqual([1, 4, 5, 8, 12, 16]);
    expect(wizard.data.levels.find((l) => l.level === 4)?.scoreImprovement).toBe(true);
    expect(wizard.data.levels[0]?.features[0]?.name).toBe('Arcane Recovery');
  });
});

describe('SRD 5.1 classes (docs/BUILDER.md, the 2014 builder)', () => {
  it('puts back the two improvement levels the source data lacks, with the class’s own text', () => {
    const raw = (name: string, levels: number[]) => ({
      key: `srd_${name.toLowerCase()}`,
      name,
      hit_dice: 'D8',
      features: [
        {
          name: 'Ability Score Improvement',
          desc: 'You can increase one ability score of your choice by 2.',
          feature_type: 'CLASS_LEVEL_FEATURE',
          gained_at: levels.map((level) => ({ level })),
        },
      ],
    });
    const improvements = (name: string, levels: number[], ctx: Open5eContext) => {
      const record = normalizeClass(raw(name, levels), ctx);
      if (record.kind !== 'class') throw new Error('kind');
      return record.data.levels.filter((l) => l.scoreImprovement).map((l) => l.level);
    };
    expect(improvements('Cleric', [4, 8, 16, 19], ctx2014)).toEqual([4, 8, 12, 16, 19]);
    expect(improvements('Warlock', [4, 8, 12, 19], ctx2014)).toEqual([4, 8, 12, 16, 19]);
    // Data that has them is left as it is, and so are other classes and the other edition.
    expect(improvements('Cleric', [4, 8, 12, 16, 19], ctx2014)).toEqual([4, 8, 12, 16, 19]);
    expect(improvements('Wizard', [4, 8], ctx2014)).toEqual([4, 8]);
    expect(improvements('Cleric', [4, 8, 16], ctx2024)).toEqual([4, 8, 16]);
    const cleric = normalizeClass(raw('Cleric', [4, 8, 16, 19]), ctx2014);
    if (cleric.kind !== 'class') throw new Error('kind');
    expect(cleric.data.levels.find((l) => l.level === 12)?.features).toMatchObject([
      {
        name: 'Ability Score Improvement',
        text: 'You can increase one ability score of your choice by 2.',
      },
    ]);
  });

  it('keeps an option list whole, putting back the heading the SRD 5.1 data lacks', () => {
    const raw = (desc: string) => ({
      key: 'srd_warlock',
      name: 'Warlock',
      hit_dice: 'D8',
      features: [
        {
          name: 'Eldritch Invocation List',
          desc,
          feature_type: 'CLASS_FEATURE_OPTION_LIST',
          gained_at: [],
        },
      ],
    });
    const list = (desc: string, ctx: Open5eContext) => {
      const record = normalizeClass(raw(desc), ctx);
      if (record.kind !== 'class') throw new Error('kind');
      expect(record.data.levels).toEqual([]);
      return record.data.extra['options:Eldritch Invocation List'];
    };
    const runOn =
      '### Agonizing Blast\r\n\r\nA blast.\r\nArmor of Shadows\r\n\r\nYou can cast mage armor.';
    expect(list(runOn, ctx2014)).toEqual([
      '### Agonizing Blast\n\nA blast.\n\n### Armor of Shadows\n\nYou can cast mage armor.',
    ]);
    const fixed =
      '### Agonizing Blast\n\nA blast.\n\n### Armor of Shadows\n\nYou can cast mage armor.';
    expect(list(fixed, ctx2014)).toEqual([fixed]);
    // The 2024 data has its headings.
    expect(list(runOn, ctx2024)).toEqual([runOn.replace(/\r\n/g, '\n')]);
  });

  it('reads the proficiencies feature, the equipment lines and the caster type from the slots', () => {
    const wizard = get('classes', 'srd_wizard', ctx2014);
    if (wizard.kind !== 'class') throw new Error('kind');
    expect(wizard.data.hd).toBe(6);
    expect(wizard.data.proficiency).toBe(
      'Intelligence, Wisdom, Arcana, History, Insight, Investigation, Medicine, Religion',
    );
    expect(wizard.data.numSkills).toBe(2);
    expect(wizard.data.weapons).toBe('Daggers, darts, slings, quarterstaffs, light crossbows');
    expect(wizard.data.armor).toBeUndefined();
    expect(wizard.data.extra['equipmentChoices']).toEqual([
      '(a) a quarterstaff or (b) a dagger',
      '(a) a component pouch or (b) an arcane focus',
      '(a) a scholar’s pack or (b) an explorer’s pack',
      'A spellbook',
    ]);
    expect(wizard.data.extra['casterType']).toEqual(['FULL']);
    expect(wizard.data.extra['table:Cantrips Known']?.[0]).toBe('3');

    const warlock = get('classes', 'srd_warlock', ctx2014);
    if (warlock.kind !== 'class') throw new Error('kind');
    expect(warlock.data.extra['casterType']).toEqual(['PACT']);
    expect(warlock.data.extra['table:Spells Known']?.[0]).toBe('2');
  });

  it('keeps a subrace’s parent by key', () => {
    const highElf = get('species', 'srd_high-elf', ctx2014);
    if (highElf.kind !== 'species') throw new Error('kind');
    expect(highElf.data.extra['subspeciesOf']).toEqual(['elf']);
    expect(get('species', 'srd-2024_dragonborn').data.extra).toEqual({});
  });

  it('reads an SRD 5.1 skill choice, in words', () => {
    const skills = ['Acrobatics', 'Animal Handling', 'Athletics', 'History', 'Insight'];
    expect(
      skillChoice('Choose two skills from Acrobatics, Animal Handling, and Athletics', skills),
    ).toEqual({ choose: 2, from: ['Acrobatics', 'Animal Handling', 'Athletics'] });
    expect(skillChoice('Choose any three', skills)).toEqual({ choose: 3, from: [] });
  });

  it('splits the proficiencies feature into its lines', () => {
    expect([
      ...proficiencyLines('**Armor:** None\r\n**Tools:** Three musical instruments').entries(),
    ]).toEqual([
      ['Armor', 'None'],
      ['Tools', 'Three musical instruments'],
    ]);
  });
});

describe('class core traits (docs/BUILDER.md)', () => {
  const skills = ['Arcana', 'Animal Handling', 'History', 'Insight', 'Nature', 'Survival'];

  it('reads the rows of a two-column table', () => {
    const table = ['|||', '|---|---|', '|Primary Ability|Strength|', '|Armor Training|None|'];
    expect(tableRows(table.join('\n'))).toEqual([
      ['Primary Ability', 'Strength'],
      ['Armor Training', 'None'],
    ]);
  });

  it('reads a skill choice, stray spaces and all, or any skills', () => {
    expect(
      skillChoice('Choose 2: Animal Handling, Na ture, In sight, or Survival', skills),
    ).toEqual({
      choose: 2,
      from: ['Animal Handling', 'Nature', 'Insight', 'Survival'],
    });
    expect(skillChoice('Choose any 3 skills', skills)).toEqual({ choose: 3, from: [] });
    expect(skillChoice('Two skills', skills)).toBeNull();
  });

  it('takes saves from the core traits row, not Open5e’s saving_throws field', () => {
    expect(savesFromCoreTraits('Strength and Constitution')).toEqual(['Strength', 'Constitution']);
    expect(savesFromCoreTraits('Dexterity and Charisma')).toEqual(['Dexterity', 'Charisma']);
    expect(savesFromCoreTraits('')).toBeNull();
    // Open5e's field gives the 2024 Fighter Dexterity and Strength; its table says otherwise.
    const raw = sample.classes.find((r) => r.key === 'srd-2024_wizard')! as O5eBase & {
      saving_throws: Array<{ name: string }>;
      features: Array<{ feature_type: string; desc: string }>;
    };
    const wrongField = {
      ...raw,
      saving_throws: [{ name: 'Dexterity' }, { name: 'Strength' }],
      features: raw.features.map((f) =>
        f.feature_type === 'CORE_TRAITS_TABLE'
          ? {
              ...f,
              desc: f.desc.replace(
                '|Saving Throw Proficiencies|Intelligence and Wisdom|',
                '|Saving Throw Proficiencies|Strength and Constitution|',
              ),
            }
          : f,
      ),
    };
    const fighterish = normalizeOpen5e('classes', wrongField, ctx2024);
    if (fighterish.kind !== 'class') throw new Error('kind');
    expect(fighterish.data.proficiency).toMatch(/^Strength, Constitution, Arcana/);
    // A class with no table (SRD 5.1) keeps the field.
    const legacy = get('classes', 'srd_wizard', ctx2014);
    if (legacy.kind !== 'class') throw new Error('kind');
    expect(legacy.data.proficiency).toMatch(/^Intelligence, Wisdom/);
  });

  it('splits starting equipment into its options', () => {
    expect(
      equipmentOptions(
        'Choose A, B, or C: (A) Chain Mail, 8 Javelins, and 4 GP; (B) Longbow, 20 Arrows, and 11 GP; or (C) 155 GP',
      ),
    ).toEqual([
      'A: Chain Mail, 8 Javelins, and 4 GP',
      'B: Longbow, 20 Arrows, and 11 GP',
      'C: 155 GP',
    ]);
    expect(equipmentOptions('')).toEqual([]);
  });
});

describe('rules (ADR 0041)', () => {
  const warnings: string[] = [];
  const ctx: Open5eContext = { ...ctx2014, warn: (m) => warnings.push(m) };
  const sets: O5eRuleset[] = [
    {
      key: 'srd_actions-in-combat',
      name: 'Actions in Combat',
      desc: 'When you take your action on your turn, you can take one of the actions presented here.',
      document: { key: 'srd-2014' },
      rules: [
        {
          key: 'srd_actions-in-combat_search',
          name: 'Search',
          index: 2,
          desc: 'When you take the **Search** action, you devote your attention to finding something.',
        },
        {
          key: 'srd_actions-in-combat_dash',
          name: 'Dash',
          index: 1,
          desc: 'When you take the Dash action, you gain extra movement for the current turn.',
        },
        {
          key: 'srd_actions-in-combat_use-an-object',
          name: 'Search',
          index: 3,
          desc: 'You normally interact with an object while doing something else.',
        },
        { key: 'srd_actions-in-combat_empty', name: 'Empty', index: 4, desc: '' },
      ],
    },
    {
      key: 'srd_cover',
      name: 'Cover',
      desc: 'Walls, trees, creatures, and other obstacles can provide cover during combat.',
      document: 'srd-2014',
      rules: [],
    },
    {
      key: 'srd_d20-tests',
      name: 'D20 Tests',
      document: { key: 'srd-2014' },
      rules: [
        {
          key: 'srd_d20-tests_ability-checks',
          name: 'Ability Checks',
          desc: 'An ability check tests a creature’s innate talent.',
        },
      ],
    },
    {
      key: 'srd_social-interaction',
      name: 'Social Interaction',
      document: { key: 'srd-2014' },
      rules: [
        {
          key: 'srd_social-interaction_ability-checks',
          name: 'Ability Checks',
          desc: 'Ability checks are key in social interactions.',
        },
      ],
    },
  ];
  const records = normalizeRulesets(sets, ctx);

  it('makes one valid record per rule in section order, and one for a section with only text', () => {
    for (const r of records) expect(CompendiumRecord.safeParse(r).success).toBe(true);
    expect(records.map((r) => r.name)).toEqual([
      'Dash',
      'Search',
      'Use an Object',
      'Cover',
      'D20 Tests: Ability Checks',
      'Social Interaction: Ability Checks',
    ]);
    const dash = records[0]!;
    expect(dash).toMatchObject({
      id: 'srd-2014:rule:srd_actions-in-combat_dash',
      key: 'dash',
      kind: 'rule',
      edition: '2014',
      data: { section: 'Actions in Combat', order: 1 },
    });
    // Markdown is kept as it is, for the compendium to render.
    expect(records[1]!.data).toMatchObject({ text: expect.stringContaining('**Search**') });
    expect(records[3]!.data).toMatchObject({ section: 'Cover', order: 0 });
  });

  it('names a misnamed rule from its key, skips empty ones, and says so', () => {
    expect(nameFromKey('srd_actions-in-combat_use-an-object', 'srd_actions-in-combat')).toBe(
      'Use an Object',
    );
    expect(warnings).toEqual([
      'rule srd_actions-in-combat_use-an-object: named "Search"; using "Use an Object" from its key',
      'rule srd_actions-in-combat_empty: no text',
    ]);
    expect(rulesetDocument(sets[1]!)).toBe('srd-2014');
    expect(rulesetDocument(sets[0]!)).toBe('srd-2014');
  });
});
