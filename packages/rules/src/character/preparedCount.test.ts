import { describe, expect, it } from 'vitest';
import { Sheet } from '@trifold/schema';
import type { ClassOption } from './definitions';
import { deriveSheet } from './derive';
import { preparedCounts } from './preparedCount';

/** The preparation count (CHARACTER-SHEET.md 16). Every class here is made up but for its name. */

const option = (key: string, name: string, over: Partial<ClassOption> = {}): ClassOption => ({
  key,
  name,
  hitDie: 8,
  saves: [],
  skills: { choose: 2, from: [] },
  armor: '',
  weapons: '',
  tools: '',
  equipment: [],
  primaryAbility: '',
  casterType: 'FULL',
  subclassLevel: 3,
  asiLevels: [4],
  column: () => '',
  features: () => [],
  ...over,
});

// 2024: the Prepared Spells column.
const wizard = option('wizard', 'Wizard', {
  castingAbility: 'int',
  column: (n, l) => (n === 'Prepared Spells' ? String(l + 3) : ''),
});
const cleric = option('cleric', 'Cleric', {
  castingAbility: 'wis',
  column: (n, l) => (n === 'Prepared Spells' ? String(l + 2) : ''),
});
const fighter = option('fighter', 'Fighter', { casterType: 'NONE' });
// 2014: worked out from the name, as the books' classes are.
const sorcerer = option('sorcerer', 'Sorcerer', { castingAbility: 'cha' });
const paladin = option('paladin', 'Paladin', { casterType: 'HALF', castingAbility: 'cha' });

let id = 0;
const spell = (level: number, prepared: boolean, cls?: string) => ({
  id: `01SPELL${String(id++).padStart(19, '0')}`,
  name: `Spell ${id}`,
  level,
  prepared,
  ...(cls ? { class: cls } : {}),
});

const sheetOf = (over: Partial<Sheet>) =>
  Sheet.parse({
    abilities: { str: 10, dex: 12, con: 14, int: 16, wis: 13, cha: 14 },
    spellcastingAbility: 'int',
    ...over,
  });

const counts = (
  sheet: Sheet,
  edition: '2024' | '2014',
  classes: ClassOption[] = [wizard, cleric, fighter, sorcerer, paladin],
) => preparedCounts(sheet, deriveSheet(sheet).modifiers, edition, { classes });

describe('the preparation count', () => {
  it("counts a 2024 class's prepared spells against its Prepared Spells column", () => {
    const sheet = sheetOf({
      classes: [{ name: 'Wizard', level: 3, subclass: '' }],
      // Cantrips and spells not prepared do not count.
      spells: [spell(0, false), spell(1, true), spell(1, true), spell(2, false), spell(2, true)],
    });
    expect(counts(sheet, '2024')).toEqual([{ name: 'Wizard', prepared: 3, limit: 6 }]);
  });

  it('works a 2014 preparer out from its level and casting modifier, and skips one that learns', () => {
    // Paladin 5: half its level (2) plus Charisma +2.
    const pal = sheetOf({
      classes: [{ name: 'Paladin', level: 5, subclass: '' }],
      spells: [spell(1, true), spell(2, true)],
    });
    expect(counts(pal, '2014')).toEqual([{ name: 'Paladin', prepared: 2, limit: 4 }]);

    const sor = sheetOf({
      classes: [{ name: 'Sorcerer', level: 5, subclass: '' }],
      spells: [spell(1, true)],
    });
    expect(counts(sor, '2014')).toEqual([]);
    // A level 1 paladin has no spells yet in 2014.
    expect(
      counts(sheetOf({ classes: [{ name: 'Paladin', level: 1, subclass: '' }] }), '2014'),
    ).toEqual([]);
  });

  it('has no count for a class the books do not offer, or with no definitions loaded', () => {
    const sheet = sheetOf({ classes: [{ name: 'Wizard', level: 3, subclass: '' }] });
    expect(counts(sheet, '2024', [fighter])).toEqual([]);
    expect(preparedCounts(sheet, deriveSheet(sheet).modifiers, '2024', null)).toEqual([]);
  });

  it("splits a multiclass character's spells by the class each is cast as", () => {
    const sheet = sheetOf({
      classes: [
        { name: 'Wizard', level: 3, subclass: '', spellcastingAbility: 'int' },
        { name: 'Cleric', level: 2, subclass: '', spellcastingAbility: 'wis' },
        { name: 'Fighter', level: 1, subclass: '' },
      ],
      spells: [
        spell(1, true, 'Wizard'),
        spell(1, true, 'cleric'),
        spell(1, true, 'Cleric'),
        // No class: the one casting with the sheet's ability, Intelligence.
        spell(1, true),
        // A class on the sheet that prepares nothing: counted for none.
        spell(1, true, 'Fighter'),
      ],
    });
    expect(counts(sheet, '2024')).toEqual([
      { name: 'Wizard', prepared: 2, limit: 6 },
      { name: 'Cleric', prepared: 2, limit: 4 },
    ]);
  });
});
