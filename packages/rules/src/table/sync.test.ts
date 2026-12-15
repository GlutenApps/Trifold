import { describe, expect, it } from 'vitest';
import {
  advanceBase,
  changeLines,
  freshBase,
  NUMBER_FIELDS,
  sameBase,
  sheetChangesOnto,
  syncPlan,
  withFields,
  type SyncValues,
} from './sync';

const values = (
  extra: { level?: number; ac?: number; hp?: number; conditions?: string[]; name?: string } = {},
): SyncValues => ({
  name: extra.name ?? 'Gimbal',
  numbers: {
    classText: `Rogue ${extra.level ?? 4}`,
    level: extra.level ?? 4,
    maxHp: 31,
    ac: extra.ac ?? 15,
    initiativeBonus: 3,
    speed: 30,
    passives: { perception: 13, insight: 11, investigation: 10 },
    saves: { dex: 6, int: 3 },
  },
  status: {
    currentHp: extra.hp ?? 31,
    tempHp: 0,
    conditions: (extra.conditions ?? []).map((name) => ({ name })),
  },
});

describe('syncPlan (ADR 0093)', () => {
  const base = { sheet: values(), card: values() };

  it('sends a value only the sheet changed to the card, and one only the card changed back', () => {
    const plan = syncPlan(base, values({ level: 5, hp: 20 }), values({ ac: 17 }));
    expect(plan.toCard).toEqual(['classText', 'level', 'currentHp']);
    expect(plan.toSheet).toEqual(['ac']);
    expect(plan.conflicts).toEqual([]);
  });

  it('calls a value both changed differently a conflict, and both changed alike nothing', () => {
    const plan = syncPlan(
      base,
      values({ hp: 38, conditions: ['Poisoned'] }),
      values({ hp: 30, conditions: ['Poisoned'] }),
    );
    expect(plan.conflicts).toEqual(['currentHp']);
    expect(plan.toCard).toEqual([]);
    expect(plan.toSheet).toEqual([]);
  });

  it('leaves a difference neither side changed as it is', () => {
    // The card's level the sheet could not take, noted as seen.
    const apart = { sheet: values(), card: values({ level: 5 }) };
    expect(syncPlan(apart, values(), values({ level: 5 }))).toEqual({
      toCard: [],
      toSheet: [],
      conflicts: [],
    });
  });

  it('keeps to the fields asked for', () => {
    const plan = syncPlan(base, values({ hp: 20 }), values(), NUMBER_FIELDS);
    expect(plan.toCard).toEqual([]);
  });
});

describe('freshBase', () => {
  it('sends the sheet’s numbers to the card, and takes the table’s HP unless changed away', () => {
    const sheet = values({ level: 5, hp: 31 });
    const card = values({ hp: 18 });
    const followed = syncPlan(freshBase(sheet, card, false), sheet, card);
    expect(followed.toCard).toEqual(['classText', 'level']);
    expect(followed.toSheet).toEqual(['currentHp']);
    const away = syncPlan(freshBase(sheet, card, true), sheet, card);
    expect(away.toCard).toEqual(['classText', 'level', 'currentHp']);
    expect(away.toSheet).toEqual([]);
  });
});

describe('advanceBase', () => {
  it('moves each value the two show alike, and a card value acknowledged', () => {
    const base = { sheet: values(), card: values() };
    const sheet = values({ ac: 17 });
    const card = values({ ac: 17, level: 5 });
    const next = advanceBase(base, sheet, card, ['level']);
    expect(next.sheet.numbers.ac).toBe(17);
    expect(next.card.numbers.ac).toBe(17);
    expect(next.sheet.numbers.level).toBe(4);
    expect(next.card.numbers.level).toBe(5);
    expect(sameBase(next, advanceBase(next, sheet, card, ['level']))).toBe(true);
    expect(sameBase(null, next)).toBe(false);
  });
});

describe('changeLines and withFields', () => {
  it('says what changed, field by field', () => {
    expect(
      changeLines(values(), values({ level: 5, hp: 20, conditions: ['Poisoned'] }), [
        'level',
        'currentHp',
        'conditions',
        'ac',
      ]),
    ).toEqual(['Level 4 → 5', 'HP 31 → 20', 'Conditions none → Poisoned']);
    const signedSave = { ...values(), numbers: { ...values().numbers, saves: { dex: 7 } } };
    expect(changeLines(values(), signedSave, ['save.dex', 'save.int'])).toEqual([
      'DEX save +6 → +7',
      'INT save +3 → —',
    ]);
  });

  it('takes only the fields named', () => {
    const next = withFields(values(), values({ level: 5, ac: 18, name: 'Pip' }), ['ac', 'name']);
    expect(next.numbers.ac).toBe(18);
    expect(next.numbers.level).toBe(4);
    expect(next.name).toBe('Pip');
  });
});

describe('sheetChangesOnto (audit 2026-12-13)', () => {
  // Main planned from `seen`; the GM changed the card to `now` before the console wrote it.
  const seen = values({ hp: 31, conditions: ['Prone'] });

  it('moves HP by what the sheet changed, on top of the GM’s own change', () => {
    const sheet = values({ hp: 25, conditions: ['Prone'] });
    const now = values({ hp: 20, conditions: ['Prone'] });
    expect(sheetChangesOnto(now, seen, sheet, ['currentHp']).status.currentHp).toBe(14);
    expect(sheetChangesOnto(values({ hp: 3 }), seen, sheet, ['currentHp']).status.currentHp).toBe(
      0,
    );
  });

  it('adds and takes off the sheet’s conditions, keeping one the GM added', () => {
    const sheet = values({ conditions: ['Poisoned'] });
    const now = values({ conditions: ['Prone', 'Grappled'] });
    const merged = sheetChangesOnto(now, seen, sheet, ['conditions']);
    expect(merged.status.conditions.map((c) => c.name)).toEqual(['Grappled', 'Poisoned']);
  });

  it('lets a new Exhaustion level from the sheet replace the card’s', () => {
    const tired = (level: number): SyncValues => ({
      ...seen,
      status: { ...seen.status, conditions: [{ name: 'Exhaustion', level }] },
    });
    const merged = sheetChangesOnto(tired(1), tired(1), tired(2), ['conditions']);
    expect(merged.status.conditions).toEqual([{ name: 'Exhaustion', level: 2 }]);
  });

  it('writes any other value only where the card still shows what main saw', () => {
    const sheet = values({ level: 5, ac: 16 });
    const now = values({ ac: 18 });
    const merged = sheetChangesOnto(now, values(), sheet, ['classText', 'level', 'ac']);
    expect(merged.numbers).toMatchObject({ level: 5, classText: 'Rogue 5', ac: 18 });
  });

  it('leaves the card it was given as it was', () => {
    const now = values({ hp: 20, conditions: ['Prone'] });
    const before = JSON.parse(JSON.stringify(now)) as SyncValues;
    sheetChangesOnto(now, seen, values({ hp: 25 }), ['currentHp', 'conditions', 'ac']);
    expect(now).toEqual(before);
  });
});
