import { describe, expect, it } from 'vitest';
import {
  NO_NPC_FILTER,
  groupNpcs,
  matchesNpcFilter,
  npcFilterIsOn,
  npcHasStatus,
  npcNoneCount,
  npcValueKey,
  npcValueOptions,
  type FilterableNpc,
} from './npcFilter';

const npc = (over: Partial<FilterableNpc> & { name: string }): FilterableNpc => ({
  role: '',
  location: '',
  isAlive: true,
  ...over,
});

const harbour = [
  npc({ name: 'Tam Reed', role: 'Harbourmaster', location: 'Dockside' }),
  npc({ name: 'Wren Hale', role: 'smuggler', location: 'dockside ' }),
  npc({ name: 'Old Bess', role: 'Smuggler', location: 'Dockside' }),
  npc({ name: 'Brother Ash', role: 'Cult leader', location: 'Old  Mill' }),
  npc({ name: 'Nobody', isAlive: false, hp: { current: 0, max: 9 } }),
];

describe('npcValueKey', () => {
  it('ignores case and spaces around and between words', () => {
    expect(npcValueKey('  Old   Mill ')).toBe('old mill');
    expect(npcValueKey('')).toBe('');
  });
});

describe('npcValueOptions', () => {
  it('counts values that differ only in case or spacing as one, by name', () => {
    expect(npcValueOptions(harbour, 'location')).toEqual([
      { key: 'dockside', label: 'Dockside', count: 3 },
      { key: 'old mill', label: 'Old Mill', count: 1 },
    ]);
  });

  it('labels a value with the spelling used most, the first seen on a tie', () => {
    expect(npcValueOptions(harbour, 'role').find((o) => o.key === 'smuggler')).toEqual({
      key: 'smuggler',
      label: 'smuggler',
      count: 2,
    });
  });

  it('leaves out NPCs with none, which npcNoneCount counts', () => {
    expect(npcValueOptions([npc({ name: 'A' })], 'role')).toEqual([]);
    expect(npcNoneCount(harbour, 'location')).toBe(1);
  });
});

describe('npcHasStatus', () => {
  it('tells alive, dead, hurt, companions and claimable apart', () => {
    const hurt = npc({ name: 'H', hp: { current: 3, max: 9 } });
    const full = npc({ name: 'F', hp: { current: 9, max: 9 } });
    expect(npcHasStatus(hurt, 'hurt')).toBe(true);
    expect(npcHasStatus(full, 'hurt')).toBe(false);
    expect(npcHasStatus(npc({ name: 'S' }), 'hurt')).toBe(false);
    expect(npcHasStatus(harbour[4]!, 'dead')).toBe(true);
    expect(npcHasStatus(harbour[4]!, 'alive')).toBe(false);
    expect(npcHasStatus(npc({ name: 'C', companionOf: 'pc1' }), 'companions')).toBe(true);
    expect(npcHasStatus(npc({ name: 'P', playerControllable: true }), 'claimable')).toBe(true);
    expect(npcHasStatus(npc({ name: 'P' }), 'claimable')).toBe(false);
  });
});

describe('matchesNpcFilter', () => {
  const names = (filter: Partial<typeof NO_NPC_FILTER>) =>
    harbour.filter((n) => matchesNpcFilter(n, { ...NO_NPC_FILTER, ...filter })).map((n) => n.name);

  it('finds text in the name, role or location', () => {
    expect(names({ text: 'harbour' })).toEqual(['Tam Reed']);
    expect(names({ text: 'MILL' })).toEqual(['Brother Ash']);
    expect(names({ text: 'bess' })).toEqual(['Old Bess']);
  });

  it('picks a location or role by key, or the NPCs with none', () => {
    expect(names({ location: 'dockside' })).toEqual(['Tam Reed', 'Wren Hale', 'Old Bess']);
    expect(names({ location: '' })).toEqual(['Nobody']);
    expect(names({ location: 'dockside', role: 'smuggler' })).toEqual(['Wren Hale', 'Old Bess']);
  });

  it('applies the status with the rest', () => {
    expect(names({ status: 'dead' })).toEqual(['Nobody']);
    expect(names({ status: 'alive', location: '' })).toEqual([]);
  });

  it('passes everything with no choices on', () => {
    expect(names({})).toHaveLength(harbour.length);
  });
});

describe('npcFilterIsOn', () => {
  it('is on for any choice that hides NPCs, not for grouping', () => {
    expect(npcFilterIsOn(NO_NPC_FILTER)).toBe(false);
    expect(npcFilterIsOn({ ...NO_NPC_FILTER, groupBy: 'role' })).toBe(false);
    expect(npcFilterIsOn({ ...NO_NPC_FILTER, text: '  ' })).toBe(false);
    expect(npcFilterIsOn({ ...NO_NPC_FILTER, text: 'a' })).toBe(true);
    expect(npcFilterIsOn({ ...NO_NPC_FILTER, location: '' })).toBe(true);
    expect(npcFilterIsOn({ ...NO_NPC_FILTER, status: 'hurt' })).toBe(true);
  });
});

describe('groupNpcs', () => {
  it('groups by name, keeps the list order inside, and puts none last', () => {
    const groups = groupNpcs(harbour, 'location', 'No location');
    expect(groups.map((g) => [g.label, g.npcs.map((n) => n.name)])).toEqual([
      ['Dockside', ['Tam Reed', 'Wren Hale', 'Old Bess']],
      ['Old Mill', ['Brother Ash']],
      ['No location', ['Nobody']],
    ]);
    expect(groups.at(-1)!.key).toBe('');
  });
});
