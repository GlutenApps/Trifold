import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import {
  applyPicks,
  applySwap,
  heldOptions,
  qualifies,
  srdSubclassSwaps,
  srdSwaps,
  choiceWeapon,
  srdChoices,
  srdSubclassChoices,
  textOptions,
  toolsWithoutExpertise,
  type ChoiceContext,
} from './srdChoices';

/** Feature texts as the snapshot writes them: options in bold paragraphs or under headings. */
const TEXTS: Record<string, string> = {
  'Divine Order':
    'You have dedicated yourself to one of the following sacred roles of your choice.\n\n**Protector.** Trained for battle, you gain proficiency with Martial weapons.\n\n**Thaumaturge.** You know one extra cantrip.',
  'Fighting Style':
    'You adopt a particular style of fighting. Choose one of the following options.\n\n### Archery\n\nYou gain a +2 bonus to attack rolls you make with ranged weapons.\n\n### Defense\n\nWhile you are wearing armor, you gain a +1 bonus to AC.',
};
const featureText = (name: string) => TEXTS[name] ?? '';
const table: Record<string, string[]> = { 'Weapon Mastery': ['3', '3', '3', '4'] };
const column = (name: string, level: number) => table[name]?.[level - 1] ?? '';

const ctx: ChoiceContext = {
  feats: [
    {
      name: 'Defense',
      text: '+1 to AC in armor.',
      ref: { kind: 'feat', key: 'defense', name: 'Defense' },
      fightingStyle: true,
    },
    {
      name: 'Alert',
      text: 'Initiative.',
      ref: { kind: 'feat', key: 'alert', name: 'Alert' },
      fightingStyle: false,
    },
  ],
  weapons: [
    { name: 'Longsword', martial: true, melee: true, finesseOrLight: false },
    { name: 'Rapier', martial: true, melee: true, finesseOrLight: true },
    { name: 'Dagger', martial: false, melee: true, finesseOrLight: true },
    { name: 'Longbow', martial: true, melee: false, finesseOrLight: false },
  ],
  skills: ['Stealth', 'Perception'],
};

describe('the SRD classes’ choice features (ADR 0085)', () => {
  it('reads options from bold paragraphs and from headings', () => {
    expect(textOptions(TEXTS['Divine Order']!)).toEqual([
      { name: 'Protector', text: 'Trained for battle, you gain proficiency with Martial weapons.' },
      { name: 'Thaumaturge', text: 'You know one extra cantrip.' },
    ]);
    expect(textOptions(TEXTS['Fighting Style']!).map((o) => o.name)).toEqual([
      'Archery',
      'Defense',
    ]);
    expect(textOptions('No options here.')).toEqual([]);
  });

  it('offers a feature’s own options, and the Fighting Style feats in 2024', () => {
    expect(srdChoices('cleric', '2024', column, featureText)!(1, ctx)).toEqual([
      {
        feature: 'Divine Order',
        options: [
          { name: 'Protector', text: expect.any(String) },
          { name: 'Thaumaturge', text: expect.any(String) },
        ],
      },
    ]);
    expect(srdChoices('cleric', '2024', column, featureText)!(2, ctx)).toEqual([]);
    const style = srdChoices('fighter', '2024', column, featureText)!(1, ctx)[0]!;
    // Defense the feat, and the heading of the same name once.
    expect(style.options.map((o) => [o.name, !!o.ref])).toEqual([
      ['Archery', false],
      ['Defense', true],
    ]);
    expect(srdChoices('fighter', '2014', column, featureText)!(1, ctx)[0]!.options).toHaveLength(2);
  });

  it('counts weapon masteries from the class table, and filters a class’s weapons', () => {
    const fighter = srdChoices('fighter', '2024', column, featureText)!;
    expect(fighter(1, ctx)[1]).toMatchObject({
      feature: 'Weapon Mastery',
      choose: 3,
      of: 'weapon',
    });
    expect(fighter(2, ctx)).toEqual([]);
    expect(fighter(4, ctx)[0]).toMatchObject({ feature: 'Weapon Mastery', of: 'weapon' });
    expect(fighter(4, ctx)[0]!.choose).toBeUndefined();
    const rogue = srdChoices('rogue', '2024', column, featureText)!(1, ctx);
    expect(rogue.find((c) => c.feature === 'Weapon Mastery')!.options.map((o) => o.name)).toEqual([
      'Dagger',
      'Rapier',
    ]);
    // A Barbarian masters melee weapons.
    expect(
      srdChoices('barbarian', '2024', column, featureText)!(1, ctx)[0]!.options.map((o) => o.name),
    ).toEqual(['Dagger', 'Longsword', 'Rapier']);
  });

  it('offers Expertise from the skills given, and nothing already taken', () => {
    expect(srdChoices('rogue', '2024', column, featureText)!(1, ctx)[0]).toEqual({
      feature: 'Expertise',
      options: [
        { name: 'Perception', text: '' },
        { name: 'Stealth', text: '' },
      ],
      choose: 2,
      of: 'expertise',
    });
    const taken = srdChoices('fighter', '2024', column, featureText)!(4, {
      ...ctx,
      taken: [{ feature: 'Weapon Mastery', option: 'Longsword' }],
    });
    expect(taken[0]!.options.map((o) => o.name)).not.toContain('Longsword');
    expect(srdChoices('lamplighter', '2024', column, featureText)).toBeUndefined();
  });

  it('reads a weapon from an item record’s fields', () => {
    expect(
      choiceWeapon({ name: 'Rapier', typeCode: 'M', dmg1: '1d8', properties: ['F', 'M'] }),
    ).toEqual({ name: 'Rapier', martial: true, melee: true, finesseOrLight: true });
    expect(choiceWeapon({ name: 'Acid', typeCode: 'M', properties: [] })).toBeNull();
    expect(
      choiceWeapon({ name: 'Flame Tongue', typeCode: 'M', dmg1: '1d8', magic: true }),
    ).toBeNull();
  });

  it('writes picks: a skill’s Expertise, weapons on their feature, a feature for an option', () => {
    let n = 0;
    const sheet: { features: Sheet['features']; skills: Sheet['skills'] } = {
      features: [{ id: 'f1', name: 'Weapon Mastery', from: 'Fighter 1', text: 'Mastery text.' }],
      skills: { stealth: 'proficient' },
    };
    applyPicks(
      sheet,
      [
        { feature: 'Expertise', option: { name: 'Stealth', text: '' }, of: 'expertise' },
        { feature: 'Weapon Mastery', option: { name: 'Longsword', text: '' }, of: 'weapon' },
        { feature: 'Weapon Mastery', option: { name: 'Longbow', text: '' }, of: 'weapon' },
        {
          feature: 'Fighting Style',
          option: {
            name: 'Defense',
            text: '+1 AC.',
            ref: { kind: 'feat', key: 'defense', name: 'Defense' },
          },
        },
      ],
      'Fighter 1',
      () => `id${(n += 1)}`,
    );
    expect(sheet.skills.stealth).toBe('expertise');
    expect(sheet.features).toEqual([
      {
        id: 'f1',
        name: 'Weapon Mastery',
        from: 'Fighter 1',
        text: 'Weapons mastered: Longsword, Longbow\n\nMastery text.',
      },
      {
        id: 'id1',
        name: 'Fighting Style: Defense',
        from: 'Fighter 1',
        text: '+1 AC.',
        ref: { kind: 'feat', key: 'defense', name: 'Defense' },
      },
    ]);
    // A later level adds to the weapons named.
    applyPicks(
      sheet,
      [{ feature: 'Weapon Mastery', option: { name: 'Rapier', text: '' }, of: 'weapon' }],
      'Fighter 4',
      () => 'x',
    );
    expect(sheet.features[0]!.text).toBe(
      'Weapons mastered: Longsword, Longbow, Rapier\n\nMastery text.',
    );
  });

  it('adds to a Weapon Mastery row that is only its line, without doubling it', () => {
    const sheet = { features: [], skills: [] } as unknown as Parameters<typeof applyPicks>[0];
    const pick = (name: string) => [
      { feature: 'Weapon Mastery', option: { name, text: '' }, of: 'weapon' as const },
    ];
    // A sheet read from a PDF has no Weapon Mastery row: the first pick makes it.
    applyPicks(sheet, pick('Longsword'), 'Fighter 4', () => 'w1');
    applyPicks(sheet, pick('Rapier'), 'Fighter 10', () => 'w2');
    expect(sheet.features).toEqual([
      expect.objectContaining({
        name: 'Weapon Mastery',
        text: 'Weapons mastered: Longsword, Rapier',
      }),
    ]);
  });
});

describe('the SRD subclasses’ choice features (ADR 0085)', () => {
  const hunterText: Record<string, string> = {
    "Hunter's Prey":
      'You gain one of the following feature options of your choice.\n\n**Colossus Slayer.** Extra 1d8 damage.\n\n**Horde Breaker.** Another attack.',
    'Defensive Tactics':
      'At 7th level, you gain one of the following features of your choice.\n\n***Escape the Horde.*** Opportunity attacks against you are made with disadvantage.\n\n***Steel Will.*** You have advantage on saving throws against being frightened.',
  };
  const subText = (name: string) => hunterText[name] ?? '';

  it('asks a Champion for another Fighting Style, never the one taken', () => {
    const champion = srdSubclassChoices('champion', '2024', subText)!;
    expect(champion(6, ctx)).toEqual([]);
    const taken = { ...ctx, taken: [{ feature: 'Fighting Style', option: 'Defense' }] };
    expect(champion(7, ctx)[0]).toMatchObject({
      feature: 'Additional Fighting Style',
      options: [{ name: 'Defense' }],
    });
    // The only Fighting Style feat is taken: nothing is left to offer.
    expect(champion(7, taken)).toEqual([]);
    // 2014: from the class's Fighting Style text, at 10th level.
    const champion2014 = srdSubclassChoices('champion', '2014', subText)!;
    const withClass = { ...ctx, classFeature: featureText };
    expect(champion2014(7, withClass)).toEqual([]);
    expect(
      champion2014(10, { ...withClass, taken: [{ feature: 'Fighting Style', option: 'Archery' }] }),
    ).toMatchObject([{ feature: 'Additional Fighting Style', options: [{ name: 'Defense' }] }]);
  });

  it('asks the Hunter for each option, in bold or bold italic', () => {
    const hunter = srdSubclassChoices('hunter', '2014', subText)!;
    expect(hunter(3, ctx)[0]!.options.map((o) => o.name)).toEqual([
      'Colossus Slayer',
      'Horde Breaker',
    ]);
    expect(hunter(7, ctx)[0]!.options).toEqual([
      {
        name: 'Escape the Horde',
        text: 'Opportunity attacks against you are made with disadvantage.',
      },
      { name: 'Steel Will', text: 'You have advantage on saving throws against being frightened.' },
    ]);
  });

  it('asks for three new skills for the College of Lore, and makes them proficient', () => {
    const lore = srdSubclassChoices('college of lore', '2024', subText)!;
    const [c] = lore(3, { ...ctx, newSkills: ['Arcana', 'History', 'Nature', 'Religion'] });
    expect(c).toMatchObject({ feature: 'Bonus Proficiencies', choose: 3, of: 'skill' });
    const sheet = {
      features: [] as Sheet['features'],
      skills: { stealth: 'expertise' } as Sheet['skills'],
    };
    applyPicks(
      sheet,
      [
        { feature: 'Bonus Proficiencies', option: { name: 'Arcana', text: '' }, of: 'skill' },
        { feature: 'Bonus Proficiencies', option: { name: 'Stealth', text: '' }, of: 'skill' },
      ],
      'Bard 3',
      () => 'id',
    );
    // A skill already held keeps its Expertise.
    expect(sheet.skills).toEqual({ stealth: 'expertise', arcana: 'proficient' });
    expect(sheet.features).toEqual([]);
  });

  it('asks a sorcerer for a damage type or a dragon, and a 2014 druid for a land', () => {
    const affinity = srdSubclassChoices('draconic sorcery', '2024', subText)!(6, ctx);
    expect(affinity[0]!.options.map((o) => o.name)).toEqual([
      'Acid',
      'Cold',
      'Fire',
      'Lightning',
      'Poison',
    ]);
    const ancestor = srdSubclassChoices('draconic bloodline', '2014', subText)!(1, ctx);
    expect(ancestor[0]!.options).toContainEqual({ name: 'Gold', text: 'Damage type: Fire.' });
    expect(ancestor[0]!.options).toHaveLength(10);
    const land = srdSubclassChoices('circle of the land', '2014', subText)!;
    expect(land(3, ctx)[0]!.options.map((o) => o.name)).toContain('Forest');
    expect(land(5, ctx)).toEqual([]);
    // The 2024 land is chosen at every Long Rest, not at a level.
    expect(srdSubclassChoices('circle of the land', '2024', subText)).toBeUndefined();
  });
});

describe('the 2014 Rogue’s Expertise in thieves’ tools (ADR 0085)', () => {
  const rogue = srdChoices('rogue', '2014', column, featureText)!;

  it('offers thieves’ tools beside the skills, while the character has them without Expertise', () => {
    const tools = toolsWithoutExpertise('Armor: Light armor. Tools: Thieves’ tools, Lute.');
    expect(tools).toEqual(['Thieves’ tools', 'Lute']);
    expect(rogue(1, { ...ctx, tools })[0]!.options.map((o) => o.name)).toEqual([
      'Perception',
      'Stealth',
      'Thieves’ tools',
    ]);
    expect(toolsWithoutExpertise('Tools: Thieves’ tools (expertise).')).toEqual([]);
    // Only the Rogue's Expertise takes a tool; the Bard's does not.
    const bard = srdChoices('bard', '2014', column, featureText)!;
    expect(bard(3, { ...ctx, tools })[0]!.options.map((o) => o.name)).toEqual([
      'Perception',
      'Stealth',
    ]);
  });

  it('marks the tool’s Expertise in the Tools line, adding the line when it is missing', () => {
    const pick = (name: string) => ({
      feature: 'Expertise',
      option: { name, text: '' },
      of: 'expertise' as const,
    });
    const sheet = {
      features: [] as Sheet['features'],
      skills: { stealth: 'proficient' } as Sheet['skills'],
      otherProficiencies: 'Armor: Light armor. Tools: Thieves’ tools.',
    };
    applyPicks(sheet, [pick('Stealth'), pick('Thieves’ tools')], 'Rogue 1', () => 'id');
    expect(sheet.skills).toEqual({ stealth: 'expertise' });
    expect(sheet.otherProficiencies).toBe('Armor: Light armor. Tools: Thieves’ tools (expertise).');
    const bare = { features: [] as Sheet['features'], skills: {}, otherProficiencies: '' };
    applyPicks(bare, [pick('Thieves’ tools')], 'Rogue 1', () => 'id');
    expect(bare.otherProficiencies).toBe('Tools: Thieves’ tools (expertise).');
  });
});

describe('changing a class choice later (ADR 0085)', () => {
  it('says which 2024 choices can change, and when', () => {
    const fighter = srdSwaps('fighter', '2024', featureText)!(ctx);
    expect(fighter.map((s) => [s.feature, s.when, s.of])).toEqual([
      ['Fighting Style', 'level', undefined],
      ['Weapon Mastery', 'long', 'weapon'],
    ]);
    // Every option, the taken ones too: the sheet decides what is held.
    expect(fighter[1]!.options.map((o) => o.name)).toEqual([
      'Dagger',
      'Longbow',
      'Longsword',
      'Rapier',
    ]);
    const rogue = srdSwaps('rogue', '2024', featureText)!(ctx);
    expect(rogue.map((s) => s.feature)).toEqual(['Weapon Mastery']);
    expect(rogue[0]!.options.map((o) => o.name)).toEqual(['Dagger', 'Rapier']);
    expect(srdSwaps('cleric', '2024', featureText)).toBeUndefined();
    expect(srdSwaps('fighter', '2014', featureText)).toBeUndefined();
    const hunter = srdSubclassSwaps(
      'hunter',
      '2024',
      () => '**Colossus Slayer.** Extra damage.\n\n**Horde Breaker.** Another attack.',
    )!();
    expect(hunter.map((s) => [s.feature, s.when])).toEqual([
      ["Hunter's Prey", 'short'],
      ['Defensive Tactics', 'short'],
    ]);
    expect(srdSubclassSwaps('hunter', '2014', () => '')).toBeUndefined();
  });

  it('reads what a choice holds from the sheet, and swaps one weapon or one option', () => {
    const features: Sheet['features'] = [
      {
        id: 'w',
        name: 'Weapon Mastery',
        from: 'Fighter 1',
        text: 'Weapons mastered: Longsword, Dagger\n\nYour training…',
      },
      { id: 'p', name: "Hunter's Prey: Colossus Slayer", from: 'Ranger 3', text: 'Extra damage.' },
    ];
    const mastery = { feature: 'Weapon Mastery', of: 'weapon' as const };
    expect(heldOptions(features, mastery)).toEqual(['Longsword', 'Dagger']);
    expect(heldOptions(features, { feature: "Hunter's Prey" })).toEqual(['Colossus Slayer']);
    const picks = [
      { level: 1, feature: 'Weapon Mastery', option: 'Longsword' },
      { level: 1, feature: 'Weapon Mastery', option: 'Dagger' },
      { level: 3, feature: "Hunter's Prey", option: 'Colossus Slayer' },
    ];
    const weapon = applySwap(features, picks, {
      ...mastery,
      from: 'Dagger',
      to: { name: 'Rapier', text: '' },
    });
    expect(weapon.features[0]!.text).toBe('Weapons mastered: Longsword, Rapier\n\nYour training…');
    expect(weapon.picks).toEqual([
      { level: 1, feature: 'Weapon Mastery', option: 'Longsword' },
      { level: 1, feature: 'Weapon Mastery', option: 'Rapier' },
      { level: 3, feature: "Hunter's Prey", option: 'Colossus Slayer' },
    ]);
    // A weapon already held is not taken twice.
    expect(
      applySwap(features, picks, {
        ...mastery,
        from: 'Dagger',
        to: { name: 'Longsword', text: '' },
      }).features,
    ).toEqual(features);
    const prey = applySwap(features, picks, {
      feature: "Hunter's Prey",
      from: 'Colossus Slayer',
      to: { name: 'Horde Breaker', text: 'Another attack.' },
    });
    expect(prey.features[1]).toEqual({
      id: 'p',
      name: "Hunter's Prey: Horde Breaker",
      from: 'Ranger 3',
      text: 'Another attack.',
    });
    expect(prey.picks![2]).toEqual({ level: 3, feature: "Hunter's Prey", option: 'Horde Breaker' });
    // A sheet with no log changes its rows all the same.
    expect(
      applySwap(features, undefined, {
        ...mastery,
        from: 'Dagger',
        to: { name: 'Rapier', text: '' },
      }).picks,
    ).toBeUndefined();
  });

  it('reads and swaps a weapons line that is all the feature says', () => {
    const features: Sheet['features'] = [
      {
        id: 'w',
        name: 'Weapon Mastery',
        from: 'Rogue 1',
        text: 'Weapons mastered: Dagger, Shortbow',
      },
    ];
    const s = { feature: 'Weapon Mastery', of: 'weapon' as const };
    expect(heldOptions(features, s)).toEqual(['Dagger', 'Shortbow']);
    expect(
      applySwap(features, [], { ...s, from: 'Shortbow', to: { name: 'Rapier', text: '' } })
        .features[0]!.text,
    ).toBe('Weapons mastered: Dagger, Rapier');
  });
});

/** Option lists as the snapshot keeps them (`options:<Name>`): `### Name` headings. */
const METAMAGIC =
  'The following options are available to your Metamagic feature.\n\n### Careful Spell\n\n*Cost: 1 Sorcery Point*\n\nProtect some creatures.\n\n### Quickened Spell\n\n*Cost: 2 Sorcery Points*\n\nCast it as a Bonus Action.\n\n### Twinned Spell\n\n*Cost: 1 Sorcery Point*\n\nOne more target.';
const INVOCATIONS_2024 =
  'Eldritch Invocation options appear in alphabetical order.\n\n### Agonizing Blast\n\n*Prerequisite: Level 2+ Warlock, a Warlock Cantrip That Deals Damage*\n\nAdd your Charisma modifier.\n\n**Repeatable.** You can gain this invocation more than once.\n\n### Armor of Shadows\n\nCast Mage Armor.\n\n### **Lessons of the First Ones**\n\n*Prerequisite: Level 2+ Warlock*\n\nAn Origin feat.\n\n**Repeatable.** Choose a different feat each time.\n\n### Pact of the Blade\n\nConjure a pact weapon.\n\n### Thirsting Blade\n\n*Prerequisite: Level 5+ Warlock, Pact of the Blade Invocation*\n\nExtra Attack with the pact weapon.';
const INVOCATIONS_2014 =
  '### Agonizing Blast\n\nPrerequisite: eldritch blast cantrip\n\nAdd your Charisma modifier.\n\n### Armor of Shadows\n\nCast mage armor at will.\n\n### Thirsting Blade\n\nPrerequisite: 5th level, Pact of the Blade feature\n\nAttack twice.';
const LISTS: Record<string, string> = {
  'Metamagic Options': METAMAGIC,
  'Eldritch Invocation Options': INVOCATIONS_2024,
  'Eldritch Invocation List': INVOCATIONS_2014,
  'Pact Boon': '**Pact of the Blade.** A weapon.\n\n**Pact of the Tome.** A book.',
};
const listText = (name: string) => LISTS[name] ?? '';
const invocations: Record<string, string[]> = {
  'Eldritch Invocations': ['1', '3', '3', '3', '5', '5', '6'],
};
const invocationColumn = (name: string, level: number) => invocations[name]?.[level - 1] ?? '';

describe('the Metamagic and Eldritch Invocation options (ADR 0085)', () => {
  it('reads a heading in bold, a Repeatable option and a prerequisite', () => {
    const options = textOptions(INVOCATIONS_2024);
    expect(options.map((o) => o.name)).toEqual([
      'Agonizing Blast',
      'Armor of Shadows',
      'Lessons of the First Ones',
      'Pact of the Blade',
      'Thirsting Blade',
    ]);
    expect(options[0]).toMatchObject({ repeatable: true, prerequisite: { level: 2 } });
    expect(options[0]!.prerequisite?.options).toBeUndefined();
    expect(options[1]!.repeatable).toBeUndefined();
    expect(options[1]!.prerequisite).toBeUndefined();
    expect(options[2]).toMatchObject({ repeatable: true, prerequisite: { level: 2 } });
    expect(options[4]!.prerequisite).toEqual({ level: 5, options: ['Pact of the Blade'] });
    // SRD 5.1's lines, neither italic nor in the 2024 words.
    const legacy = textOptions(INVOCATIONS_2014);
    expect(legacy[0]!.prerequisite).toBeUndefined();
    expect(legacy[2]!.prerequisite).toEqual({ level: 5, options: ['Pact of the Blade'] });
  });

  it('checks a prerequisite against the class level and the options held', () => {
    const thirsting = { prerequisite: { level: 5, options: ['Pact of the Blade'] } };
    expect(qualifies(thirsting, 5, new Set(['pact of the blade']))).toBe(true);
    expect(qualifies(thirsting, 4, new Set(['pact of the blade']))).toBe(false);
    expect(qualifies(thirsting, 5, new Set())).toBe(false);
    expect(qualifies({}, 1, new Set())).toBe(true);
  });

  it('asks a 2024 sorcerer for two Metamagic options at 2nd, 10th and 17th level', () => {
    const sorcerer = srdChoices('sorcerer', '2024', () => '', listText)!;
    expect(sorcerer(1)).toEqual([]);
    const second = sorcerer(2);
    expect(second).toMatchObject([{ feature: 'Metamagic', choose: 2 }]);
    expect(second[0]!.options.map((o) => o.name)).toEqual([
      'Careful Spell',
      'Quickened Spell',
      'Twinned Spell',
    ]);
    expect(second[0]!.options[1]!.text).toBe(
      '*Cost: 2 Sorcery Points*\n\nCast it as a Bonus Action.',
    );
    expect(sorcerer(3)).toEqual([]);
    const tenth = sorcerer(10, {
      taken: [
        { feature: 'Metamagic', option: 'Careful Spell' },
        { feature: 'Metamagic', option: 'Twinned Spell' },
      ],
    });
    // Only one is left, so one select.
    expect(tenth).toMatchObject([{ feature: 'Metamagic', options: [{ name: 'Quickened Spell' }] }]);
    expect(tenth[0]!.choose).toBeUndefined();
    expect(sorcerer(17)[0]!.choose).toBe(2);
  });

  it('asks a 2024 warlock for invocations as the class table rises, those it qualifies for', () => {
    const warlock = srdChoices('warlock', '2024', invocationColumn, listText)!;
    // 1st level: one, with no level prerequisite and no Pact it lacks.
    const first = warlock(1);
    expect(first).toMatchObject([{ feature: 'Eldritch Invocations' }]);
    expect(first[0]!.choose).toBeUndefined();
    expect(first[0]!.options.map((o) => o.name)).toEqual(['Armor of Shadows', 'Pact of the Blade']);
    // 2nd level: two more. A Repeatable one stays on offer after it is taken.
    const taken = [
      { feature: 'Eldritch Invocations', option: 'Armor of Shadows' },
      { feature: 'Eldritch Invocations', option: 'Agonizing Blast' },
    ];
    const second = warlock(2, { taken: taken.slice(0, 1) });
    expect(second[0]!.choose).toBe(2);
    expect(second[0]!.options.map((o) => o.name)).toEqual([
      'Agonizing Blast',
      'Lessons of the First Ones',
      'Pact of the Blade',
    ]);
    expect(warlock(3)).toEqual([]);
    expect(warlock(5, { taken })[0]!.options.map((o) => o.name)).toEqual([
      'Agonizing Blast',
      'Lessons of the First Ones',
      'Pact of the Blade',
    ]);
    // Thirsting Blade once the warlock holds Pact of the Blade.
    const blade = [...taken, { feature: 'Eldritch Invocations', option: 'Pact of the Blade' }];
    expect(warlock(5, { taken: blade })[0]!.options.map((o) => o.name)).toEqual([
      'Agonizing Blast',
      'Lessons of the First Ones',
      'Thirsting Blade',
    ]);
  });

  it('asks a 2014 warlock for invocations from 2nd level, a Pact Boon opening some', () => {
    const warlock = srdChoices('warlock', '2014', () => '', listText)!;
    expect(warlock(1)).toEqual([]);
    expect(warlock(2)).toMatchObject([{ feature: 'Eldritch Invocations', choose: 2 }]);
    expect(warlock(3).map((c) => c.feature)).toEqual(['Pact Boon']);
    const fifth = (option: string) =>
      warlock(5, { taken: [{ feature: 'Pact Boon', option }] })[0]!.options.map((o) => o.name);
    expect(fifth('Pact of the Tome')).toEqual(['Agonizing Blast', 'Armor of Shadows']);
    expect(fifth('Pact of the Blade')).toEqual([
      'Agonizing Blast',
      'Armor of Shadows',
      'Thirsting Blade',
    ]);
    expect(warlock(18)[0]!.choose).toBeUndefined();
  });

  it('lets each be replaced on a new level in the class', () => {
    expect(srdSwaps('sorcerer', '2024', listText)!().map((s) => [s.feature, s.when])).toEqual([
      ['Metamagic', 'level'],
    ]);
    const warlock = srdSwaps('warlock', '2024', listText)!();
    expect(warlock.map((s) => [s.feature, s.when])).toEqual([['Eldritch Invocations', 'level']]);
    // Every option, with what it asks: Level up checks the prerequisites.
    expect(warlock[0]!.options).toHaveLength(5);
    expect(srdSwaps('warlock', '2014', listText)!().map((s) => s.feature)).toEqual([
      'Eldritch Invocations',
    ]);
    expect(srdSwaps('sorcerer', '2014', listText)).toBeUndefined();
  });

  it('gives a Repeatable option taken again a row of its own, and swaps one row of two', () => {
    const blast = textOptions(INVOCATIONS_2024)[0]!;
    const sheet = { features: [] as Sheet['features'], skills: {} };
    let n = 0;
    const pick = { feature: 'Eldritch Invocations', option: blast };
    applyPicks(sheet, [pick], 'Warlock 2', () => `f${(n += 1)}`);
    applyPicks(sheet, [pick], 'Warlock 5', () => `f${(n += 1)}`);
    expect(sheet.features.map((f) => f.name)).toEqual([
      'Eldritch Invocations: Agonizing Blast',
      'Eldritch Invocations: Agonizing Blast',
    ]);
    const armor = textOptions(INVOCATIONS_2024)[1]!;
    applyPicks(sheet, [{ feature: 'Eldritch Invocations', option: armor }], 'Warlock 5', () => 'x');
    applyPicks(sheet, [{ feature: 'Eldritch Invocations', option: armor }], 'Warlock 7', () => 'y');
    expect(sheet.features).toHaveLength(3);
    const swapped = applySwap(sheet.features, [], {
      feature: 'Eldritch Invocations',
      from: 'Agonizing Blast',
      to: { name: 'Pact of the Blade', text: 'Conjure a pact weapon.' },
    });
    expect(swapped.features.map((f) => f.name)).toEqual([
      'Eldritch Invocations: Pact of the Blade',
      'Eldritch Invocations: Agonizing Blast',
      'Eldritch Invocations: Armor of Shadows',
    ]);
  });
});
