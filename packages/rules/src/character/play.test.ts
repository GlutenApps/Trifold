import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import {
  changeSheetHp,
  followTable,
  offeredStatus,
  restStatus,
  rollSheetDeathSave,
  setSheetConditions,
  sheetDeathSaves,
  sheetHp,
  concentrationAfterHit,
  tableHit,
} from './play';
import { blankSheet } from './derive';

const base = { concentrating: undefined } as unknown as Sheet;

describe('sheetHp', () => {
  it('reads no status as full HP', () => {
    expect(sheetHp(base, 20)).toEqual({ current: 20, max: 20, temp: 0 });
  });
  it('holds current HP under a lower max', () => {
    expect(sheetHp({ status: { currentHp: 30 } }, 20).current).toBe(20);
  });
});

describe('changeSheetHp', () => {
  it('takes damage off temporary HP first and marks the status changed away', () => {
    const sheet = { ...base, status: { tempHp: 5 } } as Sheet;
    const out = changeSheetHp(sheet, 20, 'damage', 8, '2024');
    expect(out.hp).toEqual({ current: 17, max: 20, temp: 0 });
    expect(out.sheet.status).toEqual({ currentHp: 17, changedAway: true });
  });

  it('keeps no current HP once healed to full', () => {
    const sheet = { ...base, status: { currentHp: 4 } } as Sheet;
    const out = changeSheetHp(sheet, 20, 'heal', 50, '2024');
    expect(out.sheet.status).toEqual({ changedAway: true });
  });

  it('starts death saves at 0 HP and clears them on healing', () => {
    const down = changeSheetHp(base, 10, 'damage', 12, '2024').sheet;
    expect(down.status?.deathSaves).toEqual({ successes: 0, failures: 0 });
    expect(sheetDeathSaves(down, 10)).toEqual({ successes: 0, failures: 0 });
    const up = changeSheetHp(down, 10, 'heal', 1, '2024').sheet;
    expect(up.status?.deathSaves).toBeUndefined();
    expect(sheetDeathSaves(up, 10)).toBeNull();
  });

  it('sets temporary HP rather than adding it', () => {
    const sheet = { ...base, status: { tempHp: 7 } } as Sheet;
    expect(changeSheetHp(sheet, 20, 'temp', 3, '2024').hp.temp).toBe(3);
  });

  it('gives the concentration DC on damage, capped at 30 under 2024', () => {
    const sheet = { ...base, concentrating: { name: 'Bless' } } as unknown as Sheet;
    expect(changeSheetHp(sheet, 200, 'damage', 9, '2024').concentrationDc).toBe(10);
    expect(changeSheetHp(sheet, 200, 'damage', 44, '2024').concentrationDc).toBe(22);
    expect(changeSheetHp(sheet, 200, 'damage', 90, '2024').concentrationDc).toBe(30);
    expect(changeSheetHp(sheet, 200, 'damage', 90, '2014').concentrationDc).toBe(45);
    expect(changeSheetHp(sheet, 200, 'heal', 9, '2024').concentrationDc).toBeUndefined();
  });

  it('ends concentration at 0 HP', () => {
    const sheet = { ...base, concentrating: { name: 'Bless' } } as unknown as Sheet;
    const out = changeSheetHp(sheet, 10, 'damage', 10, '2024');
    expect(out.concentrationEnded).toBe('Bless');
    expect(out.concentrationDc).toBeUndefined();
    expect('concentrating' in out.sheet).toBe(false);
  });
});

describe('rollSheetDeathSave', () => {
  const down = { ...base, status: { currentHp: 0 } } as Sheet;

  it('counts successes, failures and a 1 as two', () => {
    let s = rollSheetDeathSave(down, 10, 12).sheet;
    s = rollSheetDeathSave(s, 10, 4).sheet;
    expect(s.status?.deathSaves).toEqual({ successes: 1, failures: 1 });
    const out = rollSheetDeathSave(s, 10, 1);
    expect(out.dead).toBe(true);
    expect(out.sheet.status?.deathSaves).toEqual({ successes: 1, failures: 3 });
  });

  it('keeps three successes as stable', () => {
    const s = {
      ...base,
      status: { currentHp: 0, deathSaves: { successes: 2, failures: 1 } },
    } as Sheet;
    const out = rollSheetDeathSave(s, 10, 15);
    expect(out.stable).toBe(true);
    expect(out.sheet.status?.deathSaves).toEqual({ successes: 3, failures: 1 });
  });

  it('brings a 20 back to 1 HP', () => {
    const out = rollSheetDeathSave(down, 10, 20);
    expect(sheetHp(out.sheet, 10).current).toBe(1);
    expect(out.sheet.status?.deathSaves).toBeUndefined();
  });
});

describe('setSheetConditions and restStatus', () => {
  it('keeps conditions and takes one level of exhaustion off on a long rest', () => {
    const sheet = setSheetConditions(base, [
      { id: 'poisoned', name: 'Poisoned' },
      { id: 'exhaustion', name: 'Exhaustion', level: 2 },
    ]);
    const rested = restStatus({ ...sheet, status: { ...sheet.status, currentHp: 3, tempHp: 4 } });
    expect(rested.status).toEqual({
      conditions: [
        { id: 'poisoned', name: 'Poisoned' },
        { id: 'exhaustion', name: 'Exhaustion', level: 1 },
      ],
      changedAway: true,
    });
    const again = restStatus(restStatus(rested));
    expect(again.status?.conditions).toEqual([{ id: 'poisoned', name: 'Poisoned' }]);
  });

  it('clears an empty condition list and leaves no status untouched', () => {
    expect(setSheetConditions(base, []).status).toEqual({ changedAway: true });
    expect(restStatus(base)).toBe(base);
  });
});

describe('followTable', () => {
  it('copies the table’s HP and conditions and is no longer changed away', () => {
    const sheet = { ...base, status: { currentHp: 3, changedAway: true } } as Sheet;
    const next = followTable(sheet, {
      hp: { current: 12, max: 20, temp: 2 },
      conditions: [{ id: 'c1', name: 'Exhaustion', level: 1 }],
    });
    expect(next?.status).toEqual({
      currentHp: 12,
      tempHp: 2,
      conditions: [{ id: 'c1', name: 'Exhaustion', level: 1 }],
    });
  });

  it('changes nothing when the sheet already shows the table, and drops a full status', () => {
    const sheet = { ...base, status: { currentHp: 12 } } as Sheet;
    expect(
      followTable(sheet, { hp: { current: 12, max: 20, temp: 0 }, conditions: [] }),
    ).toBeNull();
    const full = followTable(sheet, { hp: { current: 20, max: 20, temp: 0 }, conditions: [] });
    expect(full).not.toBeNull();
    expect(full).not.toHaveProperty('status');
  });

  it('keeps the sheet’s HP when the table does not track it', () => {
    const sheet = { ...base, status: { currentHp: 5, changedAway: true } } as Sheet;
    expect(followTable(sheet, { hp: null, conditions: [] })?.status).toEqual({ currentHp: 5 });
  });
});

describe('offeredStatus', () => {
  const character = (status: Sheet['status']) =>
    ({
      kind: 'trifold',
      edition: '2024',
      sheet: { ...blankSheet(), status },
    }) as never;

  it('offers only a status changed away from a table, without death saves', () => {
    expect(offeredStatus(character({ currentHp: 4 }))).toBeUndefined();
    const offered = offeredStatus(
      character({
        currentHp: 0,
        deathSaves: { successes: 1, failures: 0 },
        conditions: [{ id: 'c1', name: 'Poisoned' }],
        changedAway: true,
      }),
    );
    expect(offered).toEqual({ currentHp: 0, tempHp: 0, conditions: [{ name: 'Poisoned' }] });
  });
});

describe('concentration at the table (ADR 0083)', () => {
  const hp = (current: number, temp = 0) => ({ current, max: 40, temp });

  it('reads a fall in HP and temporary HP as damage, and nothing else', () => {
    expect(tableHit(hp(30), hp(22))).toEqual({ damage: 8, down: false });
    // Temporary HP took part of it.
    expect(tableHit(hp(30, 5), hp(27))).toEqual({ damage: 8, down: false });
    expect(tableHit(hp(30, 5), hp(30, 1))).toEqual({ damage: 4, down: false });
    expect(tableHit(hp(6), hp(0))).toEqual({ damage: 6, down: true });
    // Healing, no change, or no view to compare with: nothing.
    expect(tableHit(hp(22), hp(30))).toBeNull();
    expect(tableHit(hp(22), hp(22))).toBeNull();
    expect(tableHit(hp(22), hp(22, 5))).toBeNull();
    expect(tableHit(undefined, hp(22))).toBeNull();
    // Already down: no second drop.
    expect(tableHit(hp(0), hp(0))).toBeNull();
  });

  it('gives the save’s DC, or ends concentration at 0 HP', () => {
    const sheet: Sheet = { ...blankSheet(), concentrating: { name: 'Bless' } };
    expect(concentrationAfterHit(sheet, { damage: 8, down: false }, '2024')).toEqual({ dc: 10 });
    expect(concentrationAfterHit(sheet, { damage: 30, down: false }, '2024')).toEqual({ dc: 15 });
    // Capped at 30 under the 2024 rules only.
    expect(concentrationAfterHit(sheet, { damage: 80, down: false }, '2024')).toEqual({ dc: 30 });
    expect(concentrationAfterHit(sheet, { damage: 80, down: false }, '2014')).toEqual({ dc: 40 });
    const ended = concentrationAfterHit(sheet, { damage: 6, down: true }, '2024');
    expect(ended).toMatchObject({ ended: 'Bless' });
    expect(ended && 'sheet' in ended ? ended.sheet.concentrating : 'kept').toBeUndefined();
    expect(concentrationAfterHit(blankSheet(), { damage: 8, down: false }, '2024')).toBeNull();
  });
});
