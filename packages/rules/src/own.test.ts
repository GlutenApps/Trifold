import { describe, expect, it } from 'vitest';
import type { ClassRecord } from '@trifold/schema';
import { abilityByName } from './abilities';
import { castingAbility2014, spellCounts2014 } from './character/build2014';
import { readClass } from './character/definitions';
import { classDefinitionsFrom } from './character/importedClass';
import { multiclassGain } from './character/multiclassProficiencies';
import { hitDieOf } from './character/resources';
import { srdChoices, srdSwaps } from './character/srdChoices';
import { srdUses } from './character/srdUses';
import { own } from './own';

/** A homebrew class named after what every object has of its own accord. */
const constructorClass = {
  schemaVersion: 1,
  id: 'hb-constructor',
  sourceId: 'homebrew',
  edition: '2024',
  tags: [],
  kind: 'class',
  key: 'constructor',
  name: 'Constructor',
  displayName: 'Constructor',
  data: { hd: 10, numSkills: 2, proficiency: 'Strength, Constitution', levels: [], extra: {} },
} as unknown as ClassRecord;

describe('own', () => {
  it("finds only a table's own keys", () => {
    const table = { wizard: 6 };
    expect(own(table, 'wizard')).toBe(6);
    expect(own(table, 'constructor')).toBeUndefined();
    expect(own(table, '__proto__')).toBeUndefined();
    expect(own(table, 'toString')).toBeUndefined();
  });

  it('reads a class named Constructor as a class with no SRD extras', () => {
    expect(
      srdChoices(
        'constructor',
        '2024',
        () => '',
        () => '',
      ),
    ).toBeUndefined();
    expect(srdSwaps('constructor', '2024', () => '')).toBeUndefined();
    expect(srdUses('constructor', '2014', () => '')).toBeUndefined();
    const cls = readClass(constructorClass);
    expect(cls?.name).toBe('Constructor');
    expect(classDefinitionsFrom([constructorClass]).classes.map((c) => c.name)).toEqual([
      'Constructor',
    ]);
  });

  it('gives the plain answers for the name in the other tables', () => {
    expect(hitDieOf('Constructor')).toBe('8');
    expect(castingAbility2014('constructor')).toBeNull();
    expect(castingAbility2014('__proto__')).toBeNull();
    expect(multiclassGain({ key: 'constructor', name: 'Constructor' }, '2024')).toBeNull();
    expect(abilityByName('constructor')).toBeUndefined();
    const counts = spellCounts2014(
      { name: '__proto__', column: () => '' } as unknown as Parameters<typeof spellCounts2014>[0],
      3,
      10,
    );
    expect(counts).toEqual({ cantrips: 0, spells: 0, prepares: false, spellbook: 0 });
  });

  it('drops only a class record that cannot be read', () => {
    const broken = { ...constructorClass, key: 'broken', data: null } as unknown as ClassRecord;
    expect(classDefinitionsFrom([broken, constructorClass]).classes.map((c) => c.name)).toEqual([
      'Constructor',
    ]);
  });
});
