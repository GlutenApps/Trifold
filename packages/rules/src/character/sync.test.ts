import { describe, expect, it } from 'vitest';
import type { Character, Sheet } from '@trifold/schema';
import { blankSheet, tableNumbers } from './derive';
import { sheetSyncValues, syncFieldsFor, takeCardValues } from './sync';
import { NUMBER_FIELDS, SYNC_FIELDS, withFields, type SyncValues } from '../table/sync';

const sheet = (extra: Partial<Sheet> = {}): Sheet => ({
  ...blankSheet(),
  classes: [{ name: 'Rogue', subclass: '', level: 4 }],
  abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 12, cha: 10 },
  maxHp: 31,
  ...extra,
});

const trifold = (extra: Partial<Sheet> = {}) =>
  ({
    kind: 'trifold',
    name: 'Gimbal',
    edition: '2024',
    numbers: tableNumbers({ kind: 'external', numbers: {} as never, sheet: undefined }),
    sheet: sheet(extra),
  }) as unknown as Character;

const external = {
  kind: 'external',
  name: 'Pip',
  numbers: {
    classText: 'Bard 3',
    level: 3,
    maxHp: 20,
    ac: 13,
    initiativeBonus: 2,
    speed: 30,
    passives: { perception: 11, insight: 13, investigation: 10 },
    saves: {},
  },
} as unknown as Character;

/** The character's own values with some fields from a card that differs. */
const card = (c: Character, change: (v: SyncValues) => SyncValues) => change(sheetSyncValues(c));

describe('sheetSyncValues', () => {
  it('shows the worked-out numbers, the link, and HP and conditions from the status', () => {
    const v = sheetSyncValues(
      trifold({ status: { currentHp: 12, conditions: [{ id: 'a', name: 'Prone' }] } }),
    );
    expect(v.name).toBe('Gimbal');
    expect(v.numbers.level).toBe(4);
    expect(v.numbers.maxHp).toBe(31);
    expect(v.status).toEqual({ currentHp: 12, tempHp: 0, conditions: [{ name: 'Prone' }] });
  });

  it('keeps an External character to its numbers', () => {
    expect(syncFieldsFor(external)).toBe(NUMBER_FIELDS);
    expect(syncFieldsFor(trifold())).toBe(SYNC_FIELDS);
  });
});

describe('takeCardValues (ADR 0093)', () => {
  it('sets a card’s number by hand on a worked-out sheet, and not its level', () => {
    const c = trifold();
    const gm = card(c, (v) => ({ ...v, numbers: { ...v.numbers, ac: 18, level: 5 } }));
    const { patch, untaken } = takeCardValues(c, gm, ['ac', 'level']);
    expect(patch.sheet?.overrides).toEqual({ ac: 18 });
    expect(untaken).toEqual(['level']);
    expect(sheetSyncValues({ ...c, ...patch }).numbers.ac).toBe(18);
  });

  it('drops a hand-set number the sheet works out the same', () => {
    const c = trifold({ overrides: { ac: 18 } });
    const worked = sheetSyncValues(trifold()).numbers.ac;
    const gm = card(c, (v) => ({ ...v, numbers: { ...v.numbers, ac: worked } }));
    expect(takeCardValues(c, gm, ['ac']).patch.sheet?.overrides).toEqual({});
  });

  it('takes HP and conditions into the status, which then follows the table', () => {
    const c = trifold({
      status: { conditions: [{ id: 'keep', name: 'Poisoned' }], changedAway: true },
    });
    const gm = card(c, (v) => ({
      ...v,
      status: {
        currentHp: 20,
        tempHp: 4,
        conditions: [{ name: 'Poisoned' }, { name: 'Exhaustion', level: 2 }],
      },
    }));
    const { patch } = takeCardValues(c, gm, ['currentHp', 'tempHp', 'conditions']);
    expect(patch.sheet?.status).toEqual({
      currentHp: 20,
      tempHp: 4,
      conditions: [
        { id: 'keep', name: 'Poisoned' },
        { id: 't-Exhaustion', name: 'Exhaustion', level: 2 },
      ],
    });
  });

  it('takes an External character’s numbers as they are, and leaves its status alone', () => {
    const gm = card(external, (v) =>
      withFields(v, { ...v, numbers: { ...v.numbers, ac: 15, level: 4 } }, ['ac', 'level']),
    );
    const { patch, untaken } = takeCardValues(external, gm, ['ac', 'level', 'currentHp']);
    expect(patch.numbers?.ac).toBe(15);
    expect(patch.numbers?.level).toBe(4);
    expect(untaken).toEqual(['currentHp']);
  });

  it('takes the name and a new link, and leaves a removed link', () => {
    const c = { ...trifold(), sheetUrl: 'https://example.test/a' } as Character;
    const renamed = card(c, (v) => ({
      ...v,
      name: 'Gimbal the Bold',
      sheetUrl: 'https://example.test/b',
    }));
    expect(takeCardValues(c, renamed, ['name', 'sheetUrl']).patch).toEqual({
      name: 'Gimbal the Bold',
      sheetUrl: 'https://example.test/b',
    });
    const { sheetUrl: _gone, ...unlinked } = sheetSyncValues(c);
    expect(takeCardValues(c, unlinked, ['sheetUrl']).untaken).toEqual(['sheetUrl']);
  });
});
