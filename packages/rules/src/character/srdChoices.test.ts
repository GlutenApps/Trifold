import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import {
  applyPicks,
  applySwap,
  heldOptions,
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
