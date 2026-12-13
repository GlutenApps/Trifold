import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle, TableIntent } from '@trifold/api';
import { Combatant, type NPC, type PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { discardPendingSaves } from '../../stores/pendingSaves';
import { useSceneStore } from '../../stores/sceneStore';
import { blankNpc, blankPc } from '../campaign/CharacterEditors';
import { applyTableIntent } from './applyIntent';

const T = '2026-01-01T00:00:00.000Z';
const brannoc: PCCard = {
  ...blankPc(),
  id: 'b',
  name: 'Brannoc Hale',
  maxHp: 24,
  ac: 16,
  currentHp: 20,
};
const tobin: NPC = {
  ...blankNpc(),
  id: 'n',
  name: 'Tobin Marsh',
  hp: { current: 6, max: 9, temp: 0 },
  createdAt: T,
  updatedAt: T,
};

const fighter = (extra: Record<string, unknown> = {}) =>
  Combatant.parse({
    id: 'k',
    name: 'Brannoc Hale',
    maskedName: 'Brannoc Hale',
    ref: { kind: 'pc', pcId: 'b', name: 'Brannoc Hale' },
    role: 'ally',
    hp: { current: 20, max: 24, temp: 0 },
    ac: 16,
    ...extra,
  });

function openCampaign() {
  useCampaignStore.setState({
    current: {
      campaign: { id: 'c', slug: 'g' },
      pcs: [brannoc],
      npcs: [tobin],
      scenes: [],
    } as unknown as CampaignBundle,
  });
}

function fight(extra: Record<string, unknown> = {}) {
  useCombatStore.setState({
    encounterId: 'e',
    state: { round: 1, turnIndex: 0, combatants: [fighter(extra)], log: [], startedAt: T },
    pendingDamage: [],
  });
}

const apply = (intent: TableIntent, kind: 'pc' | 'npc' = 'pc', id = kind === 'pc' ? 'b' : 'n') =>
  applyTableIntent({ deviceLabel: 'Sam’s phone', creatureKind: kind, creatureId: id, intent });

const k = () => useCombatStore.getState().state!.combatants[0]!;
const lastSaved = <T>(fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.at(-1)?.[0] as T;

describe('applyTableIntent in the loaded fight', () => {
  beforeEach(() => {
    openCampaign();
    fight();
  });

  it('applies damage and healing as changes, so a DM’s hit and a player’s heal both count', () => {
    useCombatStore.getState().damage('k', 7); // the DM
    apply({ kind: 'hp', delta: 5 }); // the player
    expect(k().hp.current).toBe(18);
    apply({ kind: 'hp', delta: -3 });
    expect(k().hp.current).toBe(15);
  });

  it('names the device in the fight log', () => {
    apply({ kind: 'hp', delta: 5 });
    const log = useCombatStore.getState().state!.log;
    expect(log.at(-1)!.text).toMatch(/^Sam’s phone: /);
  });

  it('changes temp HP by the amount, never below 0', () => {
    apply({ kind: 'temp', delta: 5 });
    expect(k().hp.temp).toBe(5);
    apply({ kind: 'temp', delta: -9 });
    expect(k().hp.temp).toBe(0);
  });

  it('sets max HP and AC on the combatant and the PC card', async () => {
    apply({ kind: 'maxHp', value: 18 });
    expect(k().hp).toMatchObject({ max: 18, current: 18 });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
      id: 'b',
      maxHp: 18,
    });
    apply({ kind: 'ac', value: 18 });
    expect(k().ac).toBe(18);
    // The card's second write waits for its first, and carries both changes.
    await vi.waitFor(() =>
      expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
        maxHp: 18,
        ac: 18,
      }),
    );
  });

  it('adds and removes conditions', () => {
    apply({ kind: 'addCondition', name: 'Exhaustion', level: 2 });
    const added = k().conditions[0]!;
    expect(added).toMatchObject({ name: 'Exhaustion', level: 2 });
    apply({ kind: 'removeCondition', id: added.id });
    expect(k().conditions).toEqual([]);
  });

  it('takes initiative only while it is empty', () => {
    fight({ initiative: null });
    apply({ kind: 'initiative', value: 14 });
    expect(k().initiative).toBe(14);
    apply({ kind: 'initiative', value: 3 });
    expect(k().initiative).toBe(14);
  });

  it('renames the PC card, leaving the fighter as it came in (ADR 0102)', () => {
    apply({ kind: 'rename', name: 'Brannoc the Bold' });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
      id: 'b',
      name: 'Brannoc the Bold',
    });
    expect(k().name).toBe('Brannoc Hale');
  });
});

describe('applyTableIntent outside a fight', () => {
  beforeEach(() => {
    openCampaign();
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('renames the PC card (ADR 0102)', () => {
    apply({ kind: 'rename', name: 'Brannoc the Bold' });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
      name: 'Brannoc the Bold',
      currentHp: 20,
    });
  });

  it('changes the PC card’s HP within 0 and max', async () => {
    apply({ kind: 'hp', delta: 10 });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({ currentHp: 24 });
    apply({ kind: 'hp', delta: -99 });
    await vi.waitFor(() =>
      expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({ currentHp: 0 }),
    );
  });

  it('counts two changes made before the first is saved (a DM’s and a player’s)', async () => {
    const pcs = () => useCampaignStore.getState().current!.pcs;
    const before = pcs()[0]!.currentHp ?? pcs()[0]!.maxHp;
    vi.mocked(window.trifold.pcs.save).mockClear();
    apply({ kind: 'hp', delta: -5 });
    apply({ kind: 'hp', delta: -3 });
    apply({ kind: 'addCondition', name: 'Prone' });
    // The card shows all three at once, and they reach the file in order, each on the last.
    expect(pcs()[0]).toMatchObject({ currentHp: before - 8, conditions: [{ name: 'Prone' }] });
    await vi.waitFor(() => expect(window.trifold.pcs.save).toHaveBeenCalledTimes(3));
    const written = vi.mocked(window.trifold.pcs.save).mock.calls.map((c) => c[0]);
    expect(written.map((p) => p.currentHp)).toEqual([before - 5, before - 8, before - 8]);
    expect(written[2]!.conditions).toMatchObject([{ name: 'Prone' }]);
    await vi.waitFor(() => expect(pcs()[0]).toMatchObject({ currentHp: before - 8 }));
  });

  it('keeps current HP within a lowered max', () => {
    apply({ kind: 'maxHp', value: 12 });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
      maxHp: 12,
      currentHp: 12,
    });
  });

  it('keeps conditions on the PC card and the NPC outside a fight (ADR 0049)', () => {
    apply({ kind: 'addCondition', name: 'Poisoned' });
    const saved = lastSaved<PCCard>(window.trifold.pcs.save as never);
    expect(saved.conditions?.map((c) => c.name)).toEqual(['Poisoned']);
    apply({ kind: 'addCondition', name: 'Exhaustion', level: 2 }, 'npc');
    expect(lastSaved<NPC>(window.trifold.npcs.save as never).conditions).toMatchObject([
      { name: 'Exhaustion', level: 2 },
    ]);
  });

  it('removes a condition the PC card carries', () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c', slug: 'g' },
        pcs: [{ ...brannoc, conditions: [{ id: 'x', name: 'Prone', appliedRound: 0 }] }],
        npcs: [],
        scenes: [],
      } as unknown as CampaignBundle,
    });
    apply({ kind: 'removeCondition', id: 'x' });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never).conditions).toEqual([]);
  });

  it('changes an NPC’s carried HP', () => {
    apply({ kind: 'hp', delta: 2 }, 'npc');
    expect(lastSaved<NPC>(window.trifold.npcs.save as never)).toMatchObject({
      hp: { current: 8, max: 9 },
    });
  });
});

describe('applyTableIntent: temp HP (player UI redesign)', () => {
  beforeEach(() => {
    openCampaign();
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('sets temp HP to a value, and 0 clears it', () => {
    apply({ kind: 'setTemp', value: 7 });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({ tempHp: 7 });
  });

  it('takes damage from temp HP first outside a fight', () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c', slug: 'g' },
        pcs: [{ ...brannoc, tempHp: 4 }],
        npcs: [],
        scenes: [],
      } as unknown as CampaignBundle,
    });
    apply({ kind: 'hp', delta: -6 });
    expect(lastSaved<PCCard>(window.trifold.pcs.save as never)).toMatchObject({
      tempHp: 0,
      currentHp: 18,
    });
  });

  it('sets temp HP on the combatant in a fight', () => {
    fight();
    apply({ kind: 'setTemp', value: 5 });
    expect(k().hp.temp).toBe(5);
    apply({ kind: 'setTemp', value: 0 });
    expect(k().hp.temp).toBe(0);
  });
});

/** The numbers a player's HP change gives outside a fight, on each kind of creature. */
describe('applyTableIntent outside a fight: the HP numbers', () => {
  const withPc = (extra: Partial<PCCard>) =>
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c', slug: 'g' },
        pcs: [{ ...brannoc, ...extra }],
        npcs: [{ ...tobin, hp: { current: 6, max: 9, temp: 3 } }],
        scenes: [],
      } as unknown as CampaignBundle,
    });
  const pc = () => useCampaignStore.getState().current!.pcs[0]!;
  const npc = () => useCampaignStore.getState().current!.npcs[0]!;

  beforeEach(() => {
    useCombatStore.setState({ encounterId: null, state: null });
    withPc({ tempHp: 4 });
  });

  it('takes a PC’s damage from temp HP first, then current HP, never below 0', () => {
    apply({ kind: 'hp', delta: -3 });
    expect(pc()).toMatchObject({ currentHp: 20, tempHp: 1 });
    apply({ kind: 'hp', delta: -6 });
    expect(pc()).toMatchObject({ currentHp: 15, tempHp: 0 });
    apply({ kind: 'hp', delta: -99 });
    expect(pc()).toMatchObject({ currentHp: 0, tempHp: 0 });
  });

  it('heals a PC up to the maximum and leaves temp HP alone', () => {
    apply({ kind: 'hp', delta: 3 });
    expect(pc()).toMatchObject({ currentHp: 23, tempHp: 4 });
    apply({ kind: 'hp', delta: 10 });
    expect(pc()).toMatchObject({ currentHp: 24, tempHp: 4 });
    apply({ kind: 'hp', delta: 0 });
    expect(pc()).toMatchObject({ currentHp: 24, tempHp: 4 });
  });

  it('counts a PC card with no current HP as full', () => {
    const { currentHp: _hp, tempHp: _temp, ...full } = brannoc;
    useCampaignStore.setState({
      current: { campaign: { id: 'c', slug: 'g' }, pcs: [full], npcs: [], scenes: [] } as never,
    });
    apply({ kind: 'hp', delta: -5 });
    expect(pc()).toMatchObject({ currentHp: 19, tempHp: 0 });
  });

  it('holds a PC’s current HP at the maximum, also when damage leaves it above', () => {
    withPc({ currentHp: 30 });
    apply({ kind: 'hp', delta: -2 });
    expect(pc().currentHp).toBe(24);
    withPc({ currentHp: 30 });
    apply({ kind: 'hp', delta: -10 });
    expect(pc().currentHp).toBe(20);
    withPc({ currentHp: 30, tempHp: 4 });
    apply({ kind: 'hp', delta: -3 });
    expect(pc()).toMatchObject({ currentHp: 24, tempHp: 1 });
  });

  it('changes a PC’s temp HP by an amount, never below 0, or sets it', () => {
    apply({ kind: 'temp', delta: 3 });
    expect(pc().tempHp).toBe(7);
    apply({ kind: 'temp', delta: -10 });
    expect(pc().tempHp).toBe(0);
    apply({ kind: 'setTemp', value: 5 });
    expect(pc()).toMatchObject({ currentHp: 20, tempHp: 5 });
  });

  it('takes a PC’s current HP down with a lower maximum, and leaves it under a higher one', () => {
    apply({ kind: 'maxHp', value: 30 });
    expect(pc()).toMatchObject({ maxHp: 30, currentHp: 20 });
    apply({ kind: 'maxHp', value: 12 });
    expect(pc()).toMatchObject({ maxHp: 12, currentHp: 12 });
    apply({ kind: 'maxHp', value: 24 });
    expect(pc()).toMatchObject({ maxHp: 24, currentHp: 12 });
    // A card at full HP has no current HP, and a new maximum invents none.
    const { currentHp: _hp, ...full } = brannoc;
    useCampaignStore.setState({
      current: { campaign: { id: 'c', slug: 'g' }, pcs: [full], npcs: [], scenes: [] } as never,
    });
    apply({ kind: 'maxHp', value: 12 });
    expect(pc().maxHp).toBe(12);
    expect(pc()).not.toHaveProperty('currentHp');
  });

  it('gives an NPC’s carried HP the same numbers', () => {
    apply({ kind: 'hp', delta: -2 }, 'npc');
    expect(npc().hp).toEqual({ current: 6, max: 9, temp: 1 });
    apply({ kind: 'hp', delta: -4 }, 'npc');
    expect(npc().hp).toEqual({ current: 3, max: 9, temp: 0 });
    apply({ kind: 'hp', delta: 99 }, 'npc');
    expect(npc().hp).toEqual({ current: 9, max: 9, temp: 0 });
    apply({ kind: 'hp', delta: -99 }, 'npc');
    expect(npc().hp).toEqual({ current: 0, max: 9, temp: 0 });
    apply({ kind: 'temp', delta: 4 }, 'npc');
    apply({ kind: 'temp', delta: -1 }, 'npc');
    expect(npc().hp).toEqual({ current: 0, max: 9, temp: 3 });
    apply({ kind: 'temp', delta: -9 }, 'npc');
    expect(npc().hp!.temp).toBe(0);
    apply({ kind: 'setTemp', value: 6 }, 'npc');
    expect(npc().hp).toEqual({ current: 0, max: 9, temp: 6 });
  });

  it('leaves an NPC’s maximum HP and AC alone outside a fight', () => {
    vi.mocked(window.trifold.npcs.save).mockClear();
    apply({ kind: 'maxHp', value: 4 }, 'npc');
    apply({ kind: 'ac', value: 18 }, 'npc');
    expect(window.trifold.npcs.save).not.toHaveBeenCalled();
    expect(npc().hp).toEqual({ current: 6, max: 9, temp: 3 });
  });
});

/** A summon outside a fight: its HP, AC and conditions are kept on its token. */
describe('applyTableIntent on a summon outside a fight', () => {
  const token = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    label: 'Wolf',
    dead: false,
    summon: {
      ownerKind: 'pc',
      ownerId: 'b',
      spawnedBy: 'Sam’s phone',
      type: 'Wolf',
      hp: { current: 7, max: 10, temp: 2 },
      ac: 12,
      initiative: 'shared',
      concentration: false,
      concentrationLost: false,
      persistent: false,
      ...extra,
    },
  });
  const scene = (tokens: unknown[]) => ({
    schemaVersion: 1,
    id: 's1',
    kind: 'blankGrid',
    title: 'Old bridge',
    tokens,
    updatedAt: T,
  });
  const summonOf = (id = 'w') =>
    useCampaignStore
      .getState()
      .current!.scenes.flatMap((s) => s.tokens)
      .find((t) => t.id === id)!.summon!;
  const toSummon = (intent: TableIntent, id = 'w') =>
    applyTableIntent({
      deviceLabel: 'Sam’s phone',
      creatureKind: 'summon',
      creatureId: id,
      intent,
    });

  beforeEach(() => {
    useSceneStore.getState().reset();
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c', slug: 'g' },
        pcs: [brannoc],
        npcs: [],
        scenes: [scene([token('w'), { id: 'plain', label: 'Crate', dead: false }])],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    vi.mocked(window.trifold.scenes.save).mockClear();
  });
  afterEach(() => discardPendingSaves());

  it('takes damage from temp HP first and heals up to the maximum', () => {
    toSummon({ kind: 'hp', delta: -5 });
    expect(summonOf().hp).toEqual({ current: 4, max: 10, temp: 0 });
    toSummon({ kind: 'hp', delta: -99 });
    expect(summonOf().hp).toEqual({ current: 0, max: 10, temp: 0 });
    toSummon({ kind: 'hp', delta: 99 });
    expect(summonOf().hp).toEqual({ current: 10, max: 10, temp: 0 });
  });

  it('changes temp HP by an amount, never below 0, or sets it', () => {
    toSummon({ kind: 'temp', delta: 3 });
    expect(summonOf().hp).toEqual({ current: 7, max: 10, temp: 5 });
    toSummon({ kind: 'temp', delta: -9 });
    expect(summonOf().hp.temp).toBe(0);
    toSummon({ kind: 'setTemp', value: 4 });
    expect(summonOf().hp).toEqual({ current: 7, max: 10, temp: 4 });
  });

  it('takes current HP down with a lower maximum, and leaves it under a higher one', () => {
    toSummon({ kind: 'maxHp', value: 20 });
    expect(summonOf().hp).toEqual({ current: 7, max: 20, temp: 2 });
    toSummon({ kind: 'maxHp', value: 5 });
    expect(summonOf().hp).toEqual({ current: 5, max: 5, temp: 2 });
  });

  it('sets AC, and adds and removes conditions', () => {
    toSummon({ kind: 'ac', value: 15 });
    expect(summonOf()).toMatchObject({ ac: 15, hp: { current: 7, max: 10, temp: 2 } });
    toSummon({ kind: 'addCondition', name: 'Prone' });
    toSummon({ kind: 'addCondition', name: 'Exhaustion', level: 2 });
    expect(summonOf().conditions).toMatchObject([
      { name: 'Prone', appliedRound: 0 },
      { name: 'Exhaustion', level: 2 },
    ]);
    toSummon({ kind: 'removeCondition', id: summonOf().conditions![0]!.id });
    expect(summonOf().conditions!.map((c) => c.name)).toEqual(['Exhaustion']);
  });

  it('ignores initiative, a token that is no summon and a token that is gone', () => {
    const before = useCampaignStore.getState().current!.scenes;
    toSummon({ kind: 'initiative', value: 14 });
    toSummon({ kind: 'hp', delta: -3 }, 'plain');
    toSummon({ kind: 'hp', delta: -3 }, 'gone');
    // No scene was changed, so none is waiting to be saved.
    expect(useCampaignStore.getState().current!.scenes).toBe(before);
    expect(window.trifold.scenes.save).not.toHaveBeenCalled();
    expect(summonOf().hp).toEqual({ current: 7, max: 10, temp: 2 });
  });

  it('changes the open scene’s draft, where the token is in it', () => {
    useSceneStore.getState().select('s1');
    const draft = useSceneStore.getState().draft!;
    // The draft is ahead of the saved scene: the wolf was hurt in an edit not yet saved.
    useSceneStore.setState({
      draft: {
        ...draft,
        tokens: [token('w', { hp: { current: 3, max: 10, temp: 0 } })],
      } as never,
    });
    toSummon({ kind: 'hp', delta: 2 });
    const now = useSceneStore.getState().draft!.tokens.find((t) => t.id === 'w')!.summon!;
    expect(now.hp).toEqual({ current: 5, max: 10, temp: 0 });
  });

  it('goes to the summon’s combatant while it is in the loaded fight', () => {
    fight({ id: 'k', tokenId: 'w', hp: { current: 7, max: 10, temp: 2 } });
    toSummon({ kind: 'hp', delta: -5 });
    expect(k().hp).toMatchObject({ current: 4, temp: 0 });
    // The token keeps what it had: the fight has the numbers until it ends.
    expect(summonOf().hp).toEqual({ current: 7, max: 10, temp: 2 });
  });
});
