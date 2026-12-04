import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import {
  applyPicks,
  choiceWeapon,
  srdChoices,
  textOptions,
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
