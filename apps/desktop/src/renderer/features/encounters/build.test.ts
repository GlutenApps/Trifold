import {
  PC_SCHEMA_VERSION,
  type Encounter,
  type MonsterRecord,
  type PCCard,
} from '@trifold/schema';
import { describe, expect, it } from 'vitest';
import { monsterNamed, sampleRecords } from '../../test/fixtures';
import { buildCombatants, countersFromMonster, withParty } from './build';

const records = sampleRecords('src', '2014');
const byId = new Map(records.map((r) => [r.id, r]));
const monster = (name: string): MonsterRecord => monsterNamed(records, name);

const pc: PCCard = {
  schemaVersion: PC_SCHEMA_VERSION,
  id: 'pc1',
  name: 'Thora',
  playerName: 'Sam',
  classText: 'Fighter',
  level: 5,
  maxHp: 44,
  ac: 18,
  initiativeBonus: 1,
  speed: 30,
  passives: { perception: 12, insight: 10, investigation: 10 },
  saves: { str: 6 },
  notes: '',
  createdAt: '2026-09-27T00:00:00.000Z',
  updatedAt: '2026-09-27T00:00:00.000Z',
};

function encounter(overrides: Partial<Encounter> = {}): Encounter {
  const aboleth = monster('Aboleth');
  const goblin = monster('Goblin Warrior [5.5e]');
  return {
    schemaVersion: 2,
    id: 'e1',
    name: 'Test',
    notes: '',
    state: null,
    results: [],
    createdAt: '2026-09-27T00:00:00.000Z',
    updatedAt: '2026-09-27T00:00:00.000Z',
    combatants: [
      {
        id: 't1',
        ref: { kind: 'pc', pcId: 'pc1', name: 'Thora' },
        quantity: 1,
        role: 'ally',
        hidden: false,
      },
      {
        id: 't2',
        ref: {
          kind: 'record',
          ref: { recordId: goblin.id, sourceId: 'src', key: goblin.key, edition: goblin.edition },
          name: 'Goblin Warrior',
        },
        quantity: 3,
        role: 'enemy',
        hidden: false,
      },
      {
        id: 't3',
        ref: {
          kind: 'record',
          ref: {
            recordId: aboleth.id,
            sourceId: 'src',
            key: aboleth.key,
            edition: aboleth.edition,
          },
          name: 'Aboleth',
        },
        quantity: 1,
        role: 'enemy',
        hidden: true,
      },
    ],
    ...overrides,
  };
}

describe('buildCombatants', () => {
  it('expands groups, numbers names, masks creatures, rolls each its own initiative and adds a lair entry', () => {
    let n = 0;
    const result = buildCombatants(encounter(), [pc], byId, {
      rng: () => [0.1, 0.5, 0.9][n++ % 3]!,
    });
    expect(result.missing).toEqual([]);
    expect(result.hasLair).toBe(true);
    const names = result.combatants.map((c) => c.name);
    expect(names).toEqual([
      'Thora',
      'Goblin Warrior 1',
      'Goblin Warrior 2',
      'Goblin Warrior 3',
      'Aboleth',
      'Lair actions',
    ]);
    const thora = result.combatants[0]!;
    expect(thora).toMatchObject({
      initiative: null,
      initiativeBonus: 1,
      hp: { current: 44, max: 44 },
      ac: 18,
      revealed: true,
      role: 'ally',
    });
    const goblins = result.combatants.slice(1, 4);
    // Every creature rolls its own initiative (ADR 0047).
    expect(new Set(goblins.map((g) => g.initiative)).size).toBe(3);
    expect(goblins[0]).toMatchObject({
      maskedName: 'Fey',
      hp: { max: 10 },
      ac: 15,
      initiativeBonus: 2,
      revealed: false,
    });
    const aboleth = result.combatants[4]!;
    expect(aboleth.hidden).toBe(true);
    expect(aboleth.initiativeBonus).toBe(-1);
    expect(aboleth.damageResistances).toEqual([]);
    expect(result.combatants[5]).toMatchObject({ isLair: true, initiative: 20 });
  });

  it('links each numbered creature to its own placed token, and a lone token to all', () => {
    const base = encounter();
    const [thora, goblins, aboleth] = base.combatants;
    const e = encounter({
      combatants: [
        { ...thora!, tokenId: 'pc-token' },
        { ...goblins!, tokenId: 'shared', tokenIds: ['g1', 'g2', 'g3'] },
        { ...aboleth!, tokenId: 'ab' },
      ],
    });
    const result = buildCombatants(e, [pc], byId, { rng: () => 0.5 });
    expect(result.combatants.map((c) => c.tokenId)).toEqual([
      'pc-token',
      'g1',
      'g2',
      'g3',
      'ab',
      undefined,
    ]);
  });

  it('makes a horde one combatant with one token, one roll and its members’ HP pooled', () => {
    const base = encounter();
    const goblins = base.combatants.find((t) => t.quantity === 3)!;
    const e = encounter({
      combatants: [{ ...goblins, horde: true, tokenIds: ['g1', 'g2', 'g3'] }],
    });
    const result = buildCombatants(e, [], byId, { rng: () => 0.5 });
    expect(result.combatants).toHaveLength(1);
    expect(result.combatants[0]).toMatchObject({
      name: 'Goblin Warrior horde',
      maskedName: 'Fey horde',
      hp: { current: 30, max: 30 },
      horde: { size: 3, memberHp: 10 },
      tokenId: 'g1',
    });
    // Horde on a single creature changes nothing.
    const one = buildCombatants(
      encounter({ combatants: [{ ...goblins, quantity: 1, horde: true }] }),
      [],
      byId,
      {},
    );
    expect(one.combatants[0]).not.toHaveProperty('horde');
  });

  it('rolls per creature and falls back to cached values for missing records', () => {
    let n = 0;
    const rng = () => [0.1, 0.9, 0.5][n++ % 3]!;
    const e = encounter({
      combatants: [
        {
          id: 'x',
          ref: {
            kind: 'record',
            ref: { recordId: 'gone', sourceId: 'src', key: 'gone', edition: '2014' },
            name: 'Vanished',
          },
          quantity: 2,
          role: 'enemy',
          hidden: false,
          cache: { xp: 50, cr: '1/4', type: 'undead', hp: 22, ac: 13 },
        },
        {
          id: 'y',
          ref: {
            kind: 'record',
            ref: { recordId: monster('Mage').id, sourceId: 'src', key: 'mage', edition: '2014' },
            name: 'Mage',
          },
          quantity: 2,
          role: 'enemy',
          hidden: false,
        },
      ],
    });
    const result = buildCombatants(e, [], byId, { rng });
    expect(result.missing).toEqual(['Vanished']);
    expect(result.combatants.slice(0, 2).map((c) => c.hp.max)).toEqual([22, 22]);
    expect(result.combatants[0]?.maskedName).toBe('Undead');
    const mages = result.combatants.slice(2);
    expect(mages[0]?.initiative).not.toBe(mages[1]?.initiative);
    expect(result.hasLair).toBe(false);
  });

  it('derives counters and recharges from features', () => {
    const { counters, recharges } = countersFromMonster(monster('Young Red Dragon'));
    expect(recharges).toEqual([
      expect.objectContaining({
        featureName: 'Fire Breath (Recharge 5–6)',
        min: 5,
        available: true,
      }),
    ]);
    expect(counters).toEqual([]);
    const aboleth = countersFromMonster(monster('Aboleth'));
    expect(aboleth.counters.map((c) => [c.name, c.max, c.resets, c.kind])).toEqual([
      ['Legendary actions', 3, 'turn', 'legendary'],
      ['Enslave', 3, 'day', 'uses'],
    ]);
  });

  it('builds one slot counter per spell level, skipping cantrips and empty levels', () => {
    const caster = records.find(
      (r): r is MonsterRecord => r.kind === 'monster' && Boolean(r.data.spellcasting?.slots),
    );
    expect(caster?.data.spellcasting?.slots).toEqual([0, 4, 3, 3, 3, 1]);
    const { counters } = countersFromMonster(caster!);
    expect(
      counters
        .filter((c) => c.kind === 'spellSlot')
        .map((c) => [c.level, c.max, c.current, c.resets]),
    ).toEqual([
      [1, 4, 4, 'longRest'],
      [2, 3, 3, 'longRest'],
      [3, 3, 3, 'longRest'],
      [4, 3, 3, 'longRest'],
      [5, 1, 1, 'longRest'],
    ]);
    expect(countersFromMonster(monster('Goblin Warrior [5.5e]')).counters).toEqual([]);
  });
});

describe('what carries between fights (ADR 0012)', () => {
  it('brings the conditions a PC card carries into the fight (ADR 0049)', () => {
    const e = encounter({ combatants: [encounter().combatants[0]!] });
    const carried = [{ id: 'x', name: 'Poisoned', appliedRound: 0 }];
    const built = buildCombatants(e, [{ ...pc, conditions: carried }], byId, {});
    expect(built.combatants[0]!.conditions).toEqual(carried);
  });

  it('starts a PC from the card’s current and temp HP, clamped to max', () => {
    const e = encounter({ combatants: [encounter().combatants[0]!] });
    const hurt = buildCombatants(e, [{ ...pc, currentHp: 12, tempHp: 3 }], byId, {});
    expect(hurt.combatants[0]!.hp).toEqual({ current: 12, max: 44, temp: 3 });
    const over = buildCombatants(e, [{ ...pc, currentHp: 90 }], byId, {});
    expect(over.combatants[0]!.hp).toEqual({ current: 44, max: 44, temp: 0 });
    expect(over.combatants[0]!.deathSaves).toBeNull();
    // Left at 0 HP by the last fight: down in this one, with death saves to make.
    const down = buildCombatants(e, [{ ...pc, currentHp: 0 }], byId, {});
    expect(down.combatants[0]!.deathSaves).toEqual({ successes: 0, failures: 0 });
  });

  it('fights a named NPC as its stat block with the HP it was left with', () => {
    const goblin = monster('Goblin Warrior [5.5e]');
    const npc = {
      schemaVersion: 2 as const,
      id: 'npc1',
      name: 'Grak',
      recordRef: { recordId: goblin.id, sourceId: 'src', key: goblin.key, edition: goblin.edition },
      role: '',
      location: '',
      notes: '',
      isAlive: true,
      hp: { current: 3, max: 7, temp: 0 },
      createdAt: '2026-09-27T00:00:00.000Z',
      updatedAt: '2026-09-27T00:00:00.000Z',
    };
    const grakRef = { kind: 'npc', npcId: 'npc1', name: 'Grak' } as const;
    const peteRef = { kind: 'npc', npcId: 'missing', name: 'Old Pete' } as const;
    const e = encounter({
      combatants: [
        { id: 'n', ref: grakRef, quantity: 1, role: 'enemy', hidden: false, tokenId: 'tok' },
        { id: 'gone', ref: peteRef, quantity: 1, role: 'neutral', hidden: false },
      ],
    });
    const result = buildCombatants(e, [], byId, { npcs: [npc] });
    const [grak, pete] = result.combatants;
    expect(grak).toMatchObject({
      name: 'Grak',
      ref: { kind: 'npc', npcId: 'npc1' },
      hp: { current: 3, max: 7, temp: 0 },
      recordId: goblin.id,
      tokenId: 'tok',
      dead: false,
    });
    expect(grak!.initiative).not.toBeNull();
    expect(pete).toMatchObject({ name: 'Old Pete', hp: { max: 1 } });
    expect(result.missing).toEqual(['Old Pete']);
  });
});

describe('withParty (ADR 0044): the fight is whoever is here', () => {
  const bram: PCCard = { ...pc, id: 'pc2', name: 'Bram' };
  const wren: PCCard = { ...pc, id: 'pc3', name: 'Wren' };
  const party = [pc, bram, wren];
  const monstersOnly = (): Encounter => ({
    ...encounter(),
    combatants: encounter().combatants.filter((t) => t.ref.kind !== 'pc'),
  });
  const pcIds = (e: Encounter) =>
    e.combatants.flatMap((t) => (t.ref.kind === 'pc' ? [[t.ref.pcId, t.tokenId ?? null]] : []));

  it('adds the party members on the map, with their tokens', () => {
    const onMap = new Map([
      ['pc2', 'tok-bram'],
      ['pc3', 'tok-wren'],
    ]);
    expect(pcIds(withParty(monstersOnly(), party, onMap))).toEqual([
      ['pc2', 'tok-bram'],
      ['pc3', 'tok-wren'],
    ]);
  });

  it('keeps a named PC once, gives it its token, and leaves out PCs elsewhere', () => {
    // Thora is named by the encounter; Bram stands on the map; Wren is elsewhere (a split party).
    const onMap = new Map([
      ['pc1', 'tok-thora'],
      ['pc2', 'tok-bram'],
    ]);
    expect(pcIds(withParty(encounter(), party, onMap))).toEqual([
      ['pc1', 'tok-thora'],
      ['pc2', 'tok-bram'],
    ]);
  });

  it('brings the whole party when nobody from it is named or on the map', () => {
    expect(pcIds(withParty(monstersOnly(), party, new Map()))).toEqual([
      ['pc1', null],
      ['pc2', null],
      ['pc3', null],
    ]);
  });

  it('started without a map: the named PCs, or the whole party when none is named', () => {
    expect(pcIds(withParty(encounter(), party, null))).toEqual([['pc1', null]]);
    expect(pcIds(withParty(monstersOnly(), party, null)).map(([id]) => id)).toEqual([
      'pc1',
      'pc2',
      'pc3',
    ]);
  });

  it('leaves the monsters as they were', () => {
    const before = monstersOnly();
    const after = withParty(before, party, null);
    expect(after.combatants.slice(0, before.combatants.length)).toEqual(before.combatants);
  });
});
