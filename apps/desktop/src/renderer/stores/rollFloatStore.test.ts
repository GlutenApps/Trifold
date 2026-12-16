import { beforeEach, describe, expect, it } from 'vitest';
import type { TableRoll } from '@trifold/api';
import { FADE_MS, FLOAT_MS, MAX_FLOATS, useRollFloatStore } from './rollFloatStore';
import { useRollLogStore } from './rollLogStore';
import { useShellStore } from './shellStore';
import { logTableRoll } from './tableRollStore';

let seq = 0;
const roll = (by: string, total: number, label = '1d20'): TableRoll => ({
  id: `t${++seq}`,
  at: Date.now(),
  by,
  label,
  expression: label,
  total,
  faces: `${label}: ${total}`,
});
const floats = () => useRollFloatStore.getState().floats;
const NONE = new Set<string>();

describe('table roll floats (ADR 0099)', () => {
  beforeEach(() => {
    useRollLogStore.getState().clear();
    useRollFloatStore.setState({ floats: [], logTab: 'mine', highlight: null, unseen: 0 });
    useShellStore.setState({ pop: null });
  });

  it('keeps one float per roller: a new roll replaces it in place and counts what it covered', () => {
    logTableRoll(roll('Brannoc Hale', 12));
    logTableRoll(roll('Wren Ashby', 7));
    useRollFloatStore.getState().tick(3000, NONE);
    logTableRoll(roll('Brannoc Hale', 18, 'Stealth check: 1d20+7'));
    expect(floats().map((f) => [f.by, f.total, f.more])).toEqual([
      ['Brannoc Hale', 18, 1],
      ['Wren Ashby', 7, 0],
    ]);
    // Its time starts again; the other roller's runs on.
    expect(floats()[0]!.left).toBe(FLOAT_MS);
    expect(floats()[1]!.left).toBe(FLOAT_MS - 3000);
    // Each float points at its roll in the log, which keeps every roll.
    expect(useRollLogStore.getState().entries).toHaveLength(3);
    expect(floats()[0]!.entryId).toBe(useRollLogStore.getState().entries[0]!.id);
  });

  it('goes by who the table says rolled, not the name: two of a name, and a rename', () => {
    logTableRoll({ ...roll('Ash', 12), byId: 'pc:ash-one' });
    logTableRoll({ ...roll('Ash', 7), byId: 'pc:ash-two' });
    expect(floats().map((f) => [f.by, f.total])).toEqual([
      ['Ash', 12],
      ['Ash', 7],
    ]);
    // Renamed mid-session: still the same roller's float, under the new name.
    logTableRoll({ ...roll('Ash the Bold', 15), byId: 'pc:ash-one' });
    expect(floats().map((f) => [f.by, f.total, f.more])).toEqual([
      ['Ash the Bold', 15, 1],
      ['Ash', 7, 0],
    ]);
  });

  it('goes after its time, waits while the pointer is on it, and shows at most six', () => {
    logTableRoll(roll('Brannoc Hale', 12));
    const held = new Set(['Brannoc Hale']);
    useRollFloatStore.getState().tick(FLOAT_MS * 2, held);
    expect(floats()[0]!.left).toBeGreaterThan(FADE_MS);
    useRollFloatStore.getState().tick(FLOAT_MS, NONE);
    expect(floats()).toEqual([]);

    for (let i = 0; i < MAX_FLOATS; i++) {
      logTableRoll(roll(`Roller ${i}`, i));
      useRollFloatStore.getState().tick(100, NONE);
    }
    logTableRoll(roll('Roller new', 20));
    // The one closest to going made way; the newcomer joins at the bottom.
    expect(floats()).toHaveLength(MAX_FLOATS);
    expect(floats()[0]!.by).toBe('Roller 1');
    expect(floats().at(-1)!.by).toBe('Roller new');
  });

  it('does not float while the Dice pop-up is open, and counts rolls the Mine tab hides', () => {
    useShellStore.setState({ pop: 'dice' });
    logTableRoll(roll('Wren Ashby', 9));
    expect(floats()).toEqual([]);
    expect(useRollFloatStore.getState().unseen).toBe(1);
    useRollFloatStore.getState().setLogTab('table');
    expect(useRollFloatStore.getState().unseen).toBe(0);
    logTableRoll(roll('Wren Ashby', 4));
    expect(useRollFloatStore.getState().unseen).toBe(0);
  });

  it('does not count a player’s own roll as unseen: Mine shows it', () => {
    useShellStore.setState({ pop: 'dice' });
    logTableRoll(roll('Wren Ashby', 9), true);
    expect(useRollFloatStore.getState().unseen).toBe(0);
  });

  it('opens the Table tab on the roll a float was clicked for', () => {
    logTableRoll(roll('Wren Ashby', 9));
    const [float] = floats();
    useRollFloatStore.getState().showInLog(float!.entryId);
    expect(useShellStore.getState().pop).toBe('dice');
    expect(useRollFloatStore.getState()).toMatchObject({
      floats: [],
      logTab: 'table',
      highlight: float!.entryId,
    });
  });

  it('marks a player’s own table roll for their Mine tab', () => {
    logTableRoll(roll('Brannoc Hale', 12), true);
    logTableRoll(roll('Wren Ashby', 7));
    expect(useRollLogStore.getState().entries.map((e) => [e.actor, e.mine])).toEqual([
      ['Wren Ashby', undefined],
      ['Brannoc Hale', true],
    ]);
  });
});
