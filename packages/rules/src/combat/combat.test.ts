import { describe, expect, it } from 'vitest';
import {
  advanceTurn,
  applyDamage,
  applyDeathSave,
  failedOnce,
  isStable,
  applyHealing,
  applyHpDelta,
  combatantFor,
  compareInitiative,
  concentrationDc,
  damageAfter,
  damageMultiplier,
  grantTempHp,
  hpUnderMax,
  numberedNames,
  parseRollRequest,
  rewindTurn,
  rollAttack,
  rollD20,
  rollRequest,
  type TurnCombatant,
  upNextIndex,
  withMaxHp,
} from './index';

function seq(values: number[], sides: number) {
  let i = 0;
  return () => {
    const v = values[i % values.length] ?? 1;
    i += 1;
    return (v - 1) / sides;
  };
}

describe('d20 and attack rolls', () => {
  it('applies advantage and disadvantage', () => {
    expect(rollD20(3, 'advantage', seq([4, 17], 20))).toMatchObject({
      faces: [4, 17],
      natural: 17,
      total: 20,
    });
    expect(rollD20(3, 'disadvantage', seq([4, 17], 20))).toMatchObject({ natural: 4, total: 7 });
    expect(rollD20(3, 'normal', seq([11], 20))).toMatchObject({ faces: [11], total: 14 });
  });

  it('detects crits and doubles the dice but not the modifier', () => {
    // d20 = 20, then damage dice 2d6 doubled to 4d6 → faces 3,3,3,3
    const r = rollAttack(
      { toHit: 5, damage: '2d6+3', extraDamage: [{ damage: '1d6', damageType: 'fire' }] },
      'normal',
      seq([20, 3, 3, 3, 3, 4, 4], 20),
    );
    expect(r.crit).toBe(true);
    expect(r.damage?.expression).toBe('4d6+3');
    expect(r.extraDamage[0]?.expression).toBe('2d6');
    expect(r.extraDamage[0]?.damageType).toBe('fire');
  });

  it('rolls damage only when there is no to-hit', () => {
    const r = rollAttack({ damage: '3d6' }, 'normal', seq([2], 6));
    expect(r.crit).toBe(false);
    expect(r.damage?.total).toBe(6);
  });
});

describe('roller requests', () => {
  it('parses adv/dis suffixes and bare modifiers', () => {
    expect(parseRollRequest('d20 adv')).toEqual({ expression: 'd20', mode: 'advantage' });
    expect(parseRollRequest('1d20+5 dis')).toEqual({ expression: '1d20+5', mode: 'disadvantage' });
    expect(parseRollRequest('+5')).toEqual({ expression: '1d20+5', mode: 'normal' });
    expect(parseRollRequest('2d6+3')).toEqual({ expression: '2d6+3', mode: 'normal' });
    expect(parseRollRequest('')).toBeNull();
    expect(parseRollRequest('nope')).toBeNull();
  });

  it('rolls advantage on a single d20 request', () => {
    const r = rollRequest({ expression: 'd20+2', mode: 'advantage' }, seq([3, 18], 20));
    expect(r.total).toBe(20);
    expect(r.d20?.faces).toEqual([3, 18]);
  });

  it('rolls the one d20 twice in a roll with other dice, and reads no adv without exactly one', () => {
    expect(parseRollRequest('1d20+1d4+5 adv')).toEqual({
      expression: '1d20+1d4+5',
      mode: 'advantage',
    });
    expect(parseRollRequest('d20+5+2 dis')).toEqual({
      expression: 'd20+5+2',
      mode: 'disadvantage',
    });
    // Advantage on no d20, or on two, is not something to roll.
    expect(parseRollRequest('2d6+3 adv')).toBeNull();
    expect(parseRollRequest('2d20 adv')).toBeNull();
    expect(parseRollRequest('1d20+1d20 dis')).toBeNull();
    expect(parseRollRequest('2d20')).toEqual({ expression: '2d20', mode: 'normal' });

    // The d20 comes up 3 and 18, the d4 2.
    const faces = [(3 - 1) / 20, (18 - 1) / 20, (2 - 1) / 4];
    let i = 0;
    const rng = () => faces[i++ % faces.length]!;
    const adv = rollRequest({ expression: '1d20+1d4+5', mode: 'advantage' }, rng);
    expect(adv.total).toBe(18 + 2 + 5);
    expect(adv.expression).toBe('1d20+1d4+5');
    expect(adv.d20).toMatchObject({ faces: [3, 18], natural: 18, modifier: 7, mode: 'advantage' });
    i = 0;
    const dis = rollRequest({ expression: '1d20+1d4+5', mode: 'disadvantage' }, rng);
    expect(dis.total).toBe(3 + 2 + 5);
    expect(dis.d20?.natural).toBe(3);
  });
});

describe('damage', () => {
  const profile = {
    vulnerabilities: ['fire'],
    resistances: ['bludgeoning, piercing, and slashing from nonmagical attacks', 'cold'],
    immunities: ['poison'],
  };

  it('picks the multiplier by type, flagging qualified entries', () => {
    expect(damageMultiplier('fire', profile)).toMatchObject({
      multiplier: 2,
      reason: 'vulnerable',
    });
    expect(damageMultiplier('Cold', profile)).toMatchObject({ multiplier: 0.5, qualified: false });
    expect(damageMultiplier('slashing', profile)).toMatchObject({
      multiplier: 0.5,
      qualified: true,
    });
    expect(damageMultiplier('poison', profile)).toMatchObject({ multiplier: 0 });
    expect(damageMultiplier('radiant', profile)).toMatchObject({ multiplier: 1 });
    expect(damageMultiplier(undefined, profile)).toMatchObject({ multiplier: 1 });
  });

  it('applies resistance, then vulnerability, to a type a creature has in both lists', () => {
    const both = { ...profile, resistances: ['fire'] };
    const m = damageMultiplier('fire', both);
    expect(m).toMatchObject({ multiplier: 1, reason: 'resistant and vulnerable' });
    expect(damageAfter(20, m)).toBe(20);
    // Halved first: an odd amount loses one.
    expect(damageAfter(21, m)).toBe(20);
    expect(damageAfter(21, damageMultiplier('fire', profile))).toBe(42);
    expect(damageAfter(21, damageMultiplier('cold', profile))).toBe(10);
    // Immunity still wins.
    expect(damageMultiplier('fire', { ...both, immunities: ['fire'] })).toMatchObject({
      multiplier: 0,
    });
  });

  it('absorbs with temp HP first and reports massive damage', () => {
    const r = applyDamage({ current: 20, max: 20, temp: 5 }, 12);
    expect(r).toMatchObject({
      absorbedByTemp: 5,
      dealt: 7,
      hp: { current: 13, temp: 0 },
      massive: false,
    });
    const half = applyDamage({ current: 20, max: 20, temp: 0 }, 11, 0.5);
    expect(half.adjusted).toBe(5);
    const huge = applyDamage({ current: 5, max: 20, temp: 0 }, 30);
    expect(huge.hp.current).toBe(0);
    expect(huge.massive).toBe(true);
  });

  it('heals to max, keeps the higher temp HP, computes the concentration DC', () => {
    expect(applyHealing({ current: 3, max: 20, temp: 0 }, 50).current).toBe(20);
    expect(grantTempHp({ current: 3, max: 20, temp: 8 }, 5).temp).toBe(8);
    expect(concentrationDc(7)).toBe(10);
    expect(concentrationDc(31)).toBe(15);
    expect(concentrationDc(90)).toBe(30);
    expect(concentrationDc(90, '2014')).toBe(45);
  });

  it('applies one signed change: damage through temp HP, healing to the maximum', () => {
    const hp = { current: 20, max: 24, temp: 4 };
    expect(applyHpDelta(hp, -3)).toEqual({ current: 20, max: 24, temp: 1 });
    expect(applyHpDelta(hp, -6)).toEqual({ current: 18, max: 24, temp: 0 });
    expect(applyHpDelta(hp, -99)).toEqual({ current: 0, max: 24, temp: 0 });
    expect(applyHpDelta(hp, 3)).toEqual({ current: 23, max: 24, temp: 4 });
    expect(applyHpDelta(hp, 99)).toEqual({ current: 24, max: 24, temp: 4 });
    expect(applyHpDelta(hp, 0)).toEqual(hp);
    // Current HP over the maximum is held at it, also after damage, which applyDamage leaves.
    expect(applyHpDelta({ current: 30, max: 24, temp: 0 }, -2).current).toBe(24);
    expect(applyDamage({ current: 30, max: 24, temp: 0 }, 2).hp.current).toBe(28);
    // What else the hit points carry stays on them.
    expect(applyHpDelta({ ...hp, note: 'kept' }, -1)).toMatchObject({ note: 'kept', temp: 3 });
  });

  it('gives a signed change the numbers of the sum it stands for, over every small case', () => {
    for (let max = 0; max <= 6; max++)
      for (let current = 0; current <= max + 2; current++)
        for (let temp = 0; temp <= 3; temp++)
          for (let delta = -10; delta <= 10; delta++) {
            const absorbed = delta < 0 ? Math.min(temp, -delta) : 0;
            expect(applyHpDelta({ current, max, temp }, delta)).toEqual({
              current: Math.min(max, Math.max(0, current + delta + absorbed)),
              max,
              temp: temp - absorbed,
            });
          }
  });

  it('holds current HP under a maximum', () => {
    expect(hpUnderMax(20, 12)).toBe(12);
    expect(hpUnderMax(20, 30)).toBe(20);
    expect(withMaxHp({ current: 7, max: 10, temp: 2 }, 5)).toEqual({ current: 5, max: 5, temp: 2 });
    expect(withMaxHp({ current: 7, max: 10, temp: 2 }, 20)).toEqual({
      current: 7,
      max: 20,
      temp: 2,
    });
  });
});

describe('initiative order and death saves', () => {
  it('sorts by initiative, lair first at ties, then dex, then order', () => {
    const list = [
      { initiative: 15, dexterity: 12, order: 0 },
      { initiative: 20, dexterity: 10, order: 1 },
      { initiative: 20, dexterity: 10, order: 2, isLair: true },
      { initiative: 15, dexterity: 14, order: 3 },
      { initiative: null, dexterity: 18, order: 4 },
    ];
    expect([...list].sort(compareInitiative).map((e) => e.order)).toEqual([2, 1, 3, 0, 4]);
  });

  it('applies death save rules', () => {
    expect(applyDeathSave({ successes: 0, failures: 0 }, 20).revived).toBe(true);
    expect(applyDeathSave({ successes: 0, failures: 1 }, 1)).toMatchObject({ dead: true });
    expect(applyDeathSave({ successes: 2, failures: 0 }, 12)).toMatchObject({
      stable: true,
      saves: { successes: 0, failures: 0 },
    });
    expect(applyDeathSave({ successes: 0, failures: 0 }, 9).saves).toEqual({
      successes: 0,
      failures: 1,
    });
  });

  it('adds a failure for damage at 0 HP, starting a stable creature again', () => {
    expect(isStable({ successes: 3, failures: 2 })).toBe(true);
    expect(isStable({ successes: 2, failures: 0 })).toBe(false);
    expect(failedOnce({ successes: 3, failures: 2 })).toEqual({ successes: 0, failures: 1 });
    expect(failedOnce({ successes: 1, failures: 1 })).toEqual({ successes: 1, failures: 2 });
    expect(failedOnce(null)).toEqual({ successes: 0, failures: 1 });
    // A critical hit is two failures, still capped at three.
    expect(failedOnce({ successes: 1, failures: 0 }, 2)).toEqual({ successes: 1, failures: 2 });
    expect(failedOnce({ successes: 0, failures: 2 }, 2)).toEqual({ successes: 0, failures: 3 });
    expect(failedOnce({ successes: 3, failures: 0 }, 2)).toEqual({ successes: 0, failures: 2 });
  });
});

describe('masking', () => {
  it('numbers groups', () => {
    expect(numberedNames('Goblin', 3)).toEqual(['Goblin 1', 'Goblin 2', 'Goblin 3']);
    expect(numberedNames('Goblin', 1)).toEqual(['Goblin']);
  });
});

describe('turn loop', () => {
  const c = (id: string, extra: Partial<TurnCombatant> = {}): TurnCombatant => ({
    id,
    name: id,
    dead: false,
    held: false,
    conditions: [],
    counters: [],
    recharges: [],
    ...extra,
  });

  it('starts at round 1, skips the dead and held, wraps into a new round', () => {
    const state = {
      round: 0,
      turnIndex: -1,
      combatants: [c('a'), c('b', { dead: true }), c('c', { held: true }), c('d')],
    };
    const t1 = advanceTurn(state, () => 0);
    expect(t1.state).toMatchObject({ round: 1, turnIndex: 0 });
    expect(t1.events.map((e) => e.text)).toEqual(['Round 1', "a's turn"]);
    const t2 = advanceTurn(t1.state, () => 0);
    expect(t2.state.turnIndex).toBe(3);
    const t3 = advanceTurn(t2.state, () => 0);
    expect(t3.state).toMatchObject({ round: 2, turnIndex: 0 });
    expect(rewindTurn(t3.state)).toMatchObject({ round: 1, turnIndex: 3 });
  });

  it('runs start-of-turn automation: recharge, legendary reset, condition expiry, round countdown', () => {
    const state = {
      round: 1,
      turnIndex: 1,
      combatants: [
        c('dragon', {
          counters: [{ id: 'la', name: 'Legendary actions', max: 3, current: 0, resets: 'turn' }],
          recharges: [{ id: 'fb', featureName: 'Fire Breath', min: 5, available: false }],
          conditions: [{ id: 'x', name: 'Blessed', duration: { kind: 'rounds', remaining: 1 } }],
        }),
        c('rogue', {
          conditions: [
            {
              id: 'y',
              name: 'Frightened',
              duration: { kind: 'untilStartOfTurn', combatantId: 'dragon' },
            },
            { id: 'z', name: 'Poisoned', duration: { kind: 'untilSave', ability: 'con', dc: 13 } },
          ],
        }),
      ],
    };
    const r = advanceTurn(state, () => 0.99); // d6 = 6 → recharged
    expect(r.state.turnIndex).toBe(0);
    expect(r.state.round).toBe(2);
    const dragon = r.state.combatants[0]!;
    expect(dragon.counters[0]?.current).toBe(3);
    expect(dragon.recharges[0]?.available).toBe(true);
    expect(dragon.conditions).toEqual([]);
    expect(r.state.combatants[1]?.conditions.map((x) => x.name)).toEqual(['Poisoned']);
    expect(r.savePrompts).toEqual([
      { combatantId: 'rogue', conditionId: 'z', conditionName: 'Poisoned', ability: 'con', dc: 13 },
    ]);
    expect(r.events.some((e) => e.text.includes('Fire Breath recharge roll 6'))).toBe(true);
  });

  it('ends untilEndOfTurn conditions when that turn ends', () => {
    const state = {
      round: 1,
      turnIndex: 0,
      combatants: [
        c('a'),
        c('b', {
          conditions: [
            { id: 'q', name: 'Marked', duration: { kind: 'untilEndOfTurn', combatantId: 'a' } },
          ],
        }),
      ],
    };
    const r = advanceTurn(state, () => 0);
    expect(r.state.combatants[1]?.conditions).toEqual([]);
  });
});

describe('upNextIndex', () => {
  const order = (turnIndex: number, flags: Array<'ok' | 'dead' | 'held'>) => ({
    turnIndex,
    combatants: flags.map((f) => ({ dead: f === 'dead', held: f === 'held' })),
  });

  it('is who Next turn would move to: the next living, non-held combatant, wrapping', () => {
    expect(upNextIndex(order(0, ['ok', 'ok', 'ok']))).toBe(1);
    expect(upNextIndex(order(0, ['ok', 'dead', 'held', 'ok']))).toBe(3);
    expect(upNextIndex(order(2, ['ok', 'ok', 'ok']))).toBe(0);
  });

  it('agrees with advanceTurn', () => {
    const c = (id: string, dead = false): TurnCombatant => ({
      id,
      name: id,
      dead,
      held: false,
      conditions: [],
      counters: [],
      recharges: [],
    });
    const state = { round: 1, turnIndex: 1, combatants: [c('a'), c('b'), c('c', true), c('d')] };
    expect(advanceTurn(state, () => 0).state.turnIndex).toBe(upNextIndex(state));
  });

  it('is nobody before the first turn, and nobody when one combatant is left', () => {
    expect(upNextIndex(order(-1, ['ok', 'ok']))).toBe(-1);
    expect(upNextIndex(order(0, ['ok', 'dead']))).toBe(-1);
    expect(upNextIndex(order(0, []))).toBe(-1);
  });
});

describe('combatantFor', () => {
  const list = [
    { id: 'a', ref: { kind: 'pc' as const, pcId: 'x', name: 'Mira' } },
    { id: 'b', ref: { kind: 'npc' as const, npcId: 'x', name: 'Reeve' } },
    { id: 'c', ref: { kind: 'custom' as const, name: 'Door' } },
  ];

  it('finds a PC or an NPC by its own id, never the other kind', () => {
    expect(combatantFor(list, 'pc', 'x')?.id).toBe('a');
    expect(combatantFor(list, 'npc', 'x')?.id).toBe('b');
    expect(combatantFor(list, 'npc', 'nope')).toBeUndefined();
    expect(combatantFor([], 'pc', 'x')).toBeUndefined();
  });
});
