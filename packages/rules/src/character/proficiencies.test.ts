import { describe, expect, it } from 'vitest';
import {
  formatProficiencies,
  normalizeProficiencyText,
  parseProficiencies,
  PROFICIENCY_GROUPS,
  PROFICIENCY_LABEL,
  proficiencyLines,
} from './proficiencies';

describe('other proficiencies and languages', () => {
  it('reads groups from sentences, whichever way the sheet wrote them', () => {
    expect(
      parseProficiencies(
        "Armor: light, medium, heavy, shields. Weapons: simple, martial. Tools: calligrapher's supplies. Languages: Common, Dwarvish.",
      ),
    ).toEqual({
      Armor: ['light', 'medium', 'heavy', 'shields'],
      Weapons: ['simple', 'martial'],
      Tools: ["calligrapher's supplies"],
      Languages: ['Common', 'Dwarvish'],
      Other: [],
    });
    // A PDF writes one group a line, and may spell it Armour.
    expect(parseProficiencies('Armour: Light, Shields\nLanguages: Common; Elvish')).toMatchObject({
      Armor: ['Light', 'Shields'],
      Languages: ['Common', 'Elvish'],
    });
  });

  it('keeps sentences it cannot place under Other, whole', () => {
    expect(parseProficiencies('Vehicles (water). Gaming set: dice').Other).toEqual([
      'Vehicles (water)',
      'Gaming set: dice',
    ]);
  });

  it('lists the sentences for the sheet under the labels the editor uses', () => {
    expect(PROFICIENCY_GROUPS.map((g) => PROFICIENCY_LABEL[g])).toEqual([
      'Armor',
      'Weapons',
      'Tools',
      'Languages',
      'Other',
    ]);
    // A label Trifold knows reads as its group's, however it was spelled; another is shown as
    // written, and a sentence with no label has none. One line a sentence, in the order written.
    expect(
      proficiencyLines(
        'Languages: Common. Armour: light, shields. weapon: simple\nGaming set: dice. Vehicles (water).',
      ),
    ).toEqual([
      { label: 'Languages', value: 'Common' },
      { label: 'Armor', value: 'light, shields' },
      { label: 'Weapons', value: 'simple' },
      { label: 'Gaming set', value: 'dice' },
      { label: null, value: 'Vehicles (water)' },
    ]);
    expect(proficiencyLines('=== ARMOR ===\nLight Armor, Shields')).toEqual([
      { label: 'Armor', value: 'Light Armor, Shields' },
    ]);
    expect(proficiencyLines('')).toEqual([]);
  });

  it('writes the groups back in order, Other last', () => {
    const p = parseProficiencies('Languages: Common. Armor: light. Gaming set: dice');
    p.Languages.push('Dwarvish');
    expect(formatProficiencies(p)).toBe(
      'Armor: light. Languages: Common, Dwarvish. Gaming set: dice.',
    );
    expect(formatProficiencies(parseProficiencies(''))).toBe('');
  });
});

describe('the heading layout some exported PDF sheets use (DATA-FORMATS.md §5.8)', () => {
  const exported =
    '=== ARMOR === \nLight Armor, Medium Armor, Shields \n\n=== WEAPONS === \n' +
    'Blowgun, Crossbow, Hand, Crossbow, Heavy, Longbow, Simple Weapons \n\n=== TOOLS === \n' +
    "Horn, Smith's Tools, Thieves' Tools \n\n=== LANGUAGES === \nCommon, Elvish, Gnomish";

  it('becomes one line per group, with weapon names turned back round', () => {
    expect(normalizeProficiencyText(exported)).toBe(
      [
        'Armor: Light Armor, Medium Armor, Shields',
        'Weapons: Blowgun, Hand Crossbow, Heavy Crossbow, Longbow, Simple Weapons',
        "Tools: Horn, Smith's Tools, Thieves' Tools",
        'Languages: Common, Elvish, Gnomish',
      ].join('\n'),
    );
  });

  it('is read into groups, and leaves text with no heading alone', () => {
    expect(parseProficiencies(exported).Weapons).toEqual([
      'Blowgun',
      'Hand Crossbow',
      'Heavy Crossbow',
      'Longbow',
      'Simple Weapons',
    ]);
    const plain = 'Armor: Light\nWeapons: Crossbow, Hand';
    expect(normalizeProficiencyText(plain)).toBe(plain);
    const once = normalizeProficiencyText(exported);
    expect(normalizeProficiencyText(once)).toBe(once);
  });
});
