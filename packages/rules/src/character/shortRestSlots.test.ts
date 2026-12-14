import { describe, expect, it } from 'vitest';
import { Sheet } from '@trifold/schema';
import type { ClassDefinitions, ClassOption } from './definitions';
import { withPactUsed } from './resources';
import { changesShortRestSlots, withShortRestSlots } from './shortRestSlots';

const base: ClassOption = {
  key: 'fighter',
  name: 'Fighter',
  hitDie: 10,
  saves: ['str', 'con'],
  skills: { choose: 2, from: [] },
  armor: '',
  weapons: '',
  tools: '',
  equipment: [],
  primaryAbility: 'Strength',
  casterType: 'NONE',
  subclassLevel: 3,
  asiLevels: [4],
  column: () => '',
  features: () => [],
};
const wizard: ClassOption = { ...base, key: 'wizard', name: 'Wizard', casterType: 'FULL' };
const warlock: ClassOption = {
  ...base,
  key: 'warlock',
  name: 'Warlock',
  casterType: 'PACT',
  // One slot at 1st level, two from 2nd; 2nd-level slots from 3rd.
  column: (name, level) =>
    name === 'Spell Slots'
      ? level >= 2
        ? '2'
        : '1'
      : name === 'Slot Level' && level >= 3
        ? '2nd'
        : '',
};
const defs: ClassDefinitions = { classes: [base, wizard, warlock], subclasses: [] };

const sheet = (classes: Array<[string, number]>, extra: Record<string, unknown> = {}) =>
  Sheet.parse({
    classes: classes.map(([name, level]) => ({ name, subclass: '', level })),
    ...extra,
  });

describe('what a short rest gives back, from the classes (ADR 0085, Pact Magic)', () => {
  it('keeps which Pact Magic slots were spent while the pool stays at its level', () => {
    const read = sheet(
      [
        ['Wizard', 3],
        ['Warlock', 3],
      ],
      {
        slots: [4, 4],
        // One Wizard 2nd-level slot spent by its own pip; no Pact Magic slot spent.
        slotsUsed: [0, 1],
        pactSlots: { level: 2, count: 2, used: 0 },
      },
    );
    expect(withShortRestSlots(read, defs, '2024').pactSlots).toEqual({
      level: 2,
      count: 2,
      used: 0,
    });
    // Its level changing starts the pool's count again.
    expect(
      withShortRestSlots({ ...read, pactSlots: { level: 1, count: 2, used: 1 } }, defs, '2024')
        .pactSlots,
    ).toEqual({ level: 2, count: 2 });
    // Level up uses the same rule: never more spent than the pool now holds.
    expect(withPactUsed({ level: 2, count: 3, used: 3 }, { level: 2, count: 2 })).toEqual({
      level: 2,
      count: 2,
      used: 2,
    });
  });

  it('gives back only the Pact Magic slots beside another caster', () => {
    // Wizard 3 has [4, 2]; Warlock 3 adds two 2nd-level slots, as a PDF would list them.
    const read = sheet(
      [
        ['Wizard', 3],
        ['Warlock', 3],
      ],
      { slots: [4, 4], slotsOnShortRest: true },
    );
    const done = withShortRestSlots(read, defs, '2024');
    expect(done.pactSlots).toEqual({ level: 2, count: 2 });
    expect(done.slotsOnShortRest).toBeUndefined();
  });

  it('gives every slot back when Pact Magic is the only caster', () => {
    const read = sheet(
      [
        ['Warlock', 3],
        ['Fighter', 2],
      ],
      { slots: [0, 2] },
    );
    const done = withShortRestSlots(read, defs, '2024');
    expect(done.slotsOnShortRest).toBe(true);
    expect(done.pactSlots).toBeUndefined();
  });

  it('drops the Pact Magic slots when the Warlock is taken off by hand, keeping the switch', () => {
    const was = sheet([['Wizard', 3]], {
      slots: [4, 2],
      pactSlots: { level: 2, count: 2 },
      slotsOnShortRest: false,
    });
    const done = withShortRestSlots(was, defs, '2024');
    expect(done.pactSlots).toBeUndefined();
    expect(done.slotsOnShortRest).toBe(false);
  });

  it('gives back no more Pact Magic slots than the sheet has at that level', () => {
    const typed = sheet(
      [
        ['Wizard', 3],
        ['Warlock', 3],
      ],
      { slots: [4, 1] },
    );
    expect(withShortRestSlots(typed, defs, '2024').pactSlots).toEqual({ level: 2, count: 1 });
    const none = sheet(
      [
        ['Wizard', 3],
        ['Warlock', 3],
      ],
      { slots: [4], pactSlots: { level: 2, count: 2 } },
    );
    expect(withShortRestSlots(none, defs, '2024').pactSlots).toBeUndefined();
  });

  it('leaves a sheet alone when a class has no definition', () => {
    const odd = sheet(
      [
        ['Wizard', 3],
        ['Lamplighter', 3],
      ],
      { slots: [4, 4], slotsOnShortRest: true },
    );
    expect(withShortRestSlots(odd, defs, '2024')).toBe(odd);
  });

  it('is worked out again only for changes to classes or slots', () => {
    expect(changesShortRestSlots({ classes: [] })).toBe(true);
    expect(changesShortRestSlots({ slots: [] })).toBe(true);
    expect(changesShortRestSlots({ maxHp: 10 })).toBe(false);
  });
});
