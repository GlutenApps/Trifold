import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type {
  Combatant,
  CombatantTemplate,
  CombatState,
  Encounter,
  MonsterRecord,
  NPC,
  Scene,
} from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { registerBuilderDraft } from '../encounters/builderDraft';
import { refreshNpcRows } from './npcStatBlock';
import { removeNpcEverywhere } from './npcRemoval';

/**
 * The orchestration behind deleting an NPC (ADR 0037) and saving its stat block (ADR 0039): each
 * encounter is edited where it lives now, the loaded fight, the builder's open copy, or on disk.
 */

const now = '2026-12-01T00:00:00.000Z';

const creatureId = 'creature:monster:ward-captain';
const captain = {
  id: 'n1',
  name: 'Copper Ward captain',
  recordRef: { recordId: creatureId, sourceId: 'campaign:silt', key: 'k', edition: '2024' },
  hp: { current: 20, max: 30 },
} as unknown as NPC;

const byNpc = { kind: 'npc', npcId: 'n1', name: 'Copper Ward captain' } as const;
const byRecord = {
  kind: 'record',
  ref: { recordId: creatureId, sourceId: 'campaign:silt', key: 'k', edition: '2024' },
  name: 'Copper Ward captain',
} as const;
const goblin = {
  kind: 'record',
  ref: { recordId: 'srd:goblin', sourceId: 'srd', key: 'goblin', edition: '2024' },
  name: 'Goblin',
} as const;

const row = (id: string, ref: CombatantTemplate['ref'], cache?: CombatantTemplate['cache']) =>
  ({
    id,
    ref,
    quantity: 1,
    role: 'enemy',
    hidden: false,
    ...(cache ? { cache } : {}),
  }) as CombatantTemplate;

const encounter = (id: string, combatants: CombatantTemplate[], state: unknown = null) =>
  ({
    schemaVersion: 1,
    id,
    name: id,
    combatants,
    notes: '',
    state,
    results: [],
    createdAt: now,
    updatedAt: now,
  }) as Encounter;

const fighter = (id: string, ref: unknown) =>
  ({
    id,
    name: id,
    ref,
    hp: { current: 5, max: 5, temp: 0 },
    conditions: [],
  }) as unknown as Combatant;

const fightState = (combatants: Combatant[], turnIndex = 0) =>
  ({ round: 1, turnIndex, combatants, log: [] }) as unknown as CombatState;

function openCampaign(bundle: Partial<CampaignBundle>) {
  useCampaignStore.setState({
    current: {
      campaign: { id: 'c1', name: 'Silt', slug: 'silt', settings: {} },
      encounters: [],
      scenes: [],
      pcs: [],
      npcs: [captain],
      ...bundle,
    } as unknown as CampaignBundle,
  });
}

const savedEncounters = () => vi.mocked(window.trifold.encounters.save).mock.calls.map((c) => c[0]);
const savedIds = () => savedEncounters().map((e) => e.id);

beforeEach(() => {
  registerBuilderDraft(null);
  useCombatStore.setState({ encounterId: null, state: null });
  vi.mocked(window.trifold.encounters.save).mockImplementation(async (e) => e);
  vi.mocked(window.trifold.scenes.save).mockImplementation(async (s) => s);
});

describe('removeNpcEverywhere', () => {
  const ambush = () => encounter('ambush', [row('t1', byNpc), row('t2', goblin)]);
  const watch = () => encounter('watch', [row('t3', byRecord)]);
  const quiet = () => encounter('quiet', [row('t4', goblin)]);
  const map = {
    id: 's1',
    name: 'Copper Ward',
    tokens: [
      { id: 'k1', kind: 'creature', ref: byRecord },
      { id: 'k2', kind: 'creature', ref: goblin },
      { id: 'k3', kind: 'marker', ref: byNpc },
    ],
  } as unknown as Scene;

  it('with no fight loaded and no builder open: saves each encounter, the map, then deletes', async () => {
    openCampaign({ encounters: [ambush(), watch(), quiet()], scenes: [map] });
    const order: string[] = [];
    vi.mocked(window.trifold.encounters.save).mockImplementation(async (e) => {
      order.push(`encounter:${e.id}`);
      return e;
    });
    vi.mocked(window.trifold.scenes.save).mockImplementation(async (s) => {
      order.push(`scene:${s.id}`);
      return s;
    });
    vi.mocked(window.trifold.npcs.remove).mockImplementation(async (id) => {
      order.push(`npc:${id}`);
    });
    vi.mocked(window.trifold.homebrew.remove).mockImplementation(async (id) => {
      order.push(`creature:${id}`);
    });

    await removeNpcEverywhere(captain);

    expect(order).toEqual([
      'encounter:ambush',
      'encounter:watch',
      'scene:s1',
      'npc:n1',
      `creature:${creatureId}`,
    ]);
    const byId = Object.fromEntries(savedEncounters().map((e) => [e.id, e]));
    expect(byId.ambush!.combatants.map((t) => t.id)).toEqual(['t2']);
    expect(byId.watch!.combatants).toEqual([]);
    const scene = vi.mocked(window.trifold.scenes.save).mock.calls[0]![0];
    // A marker is never a use, so it stays.
    expect(scene.tokens.map((t) => t.id)).toEqual(['k2', 'k3']);
    expect(useCampaignStore.getState().current!.npcs).toEqual([]);
  });

  it('with the fight loaded: the fight loses the NPC’s fighters and saves with the live state', async () => {
    const live = fightState(
      [fighter('g1', goblin), fighter('d1', byRecord), fighter('d2', byNpc)],
      2,
    );
    openCampaign({ encounters: [ambush(), watch()] });
    useCombatStore.setState({ encounterId: 'ambush', state: live });

    await removeNpcEverywhere(captain);

    const state = useCombatStore.getState().state!;
    expect(state.combatants.map((c) => c.id)).toEqual(['g1']);
    expect(state.turnIndex).toBe(0);
    const ambushSaves = savedEncounters().filter((e) => e.id === 'ambush');
    expect(ambushSaves).toHaveLength(1);
    expect(ambushSaves[0]!.combatants.map((t) => t.id)).toEqual(['t2']);
    expect(ambushSaves[0]!.state).toEqual(state);
    // The encounter not in the tracker is saved on disk as usual.
    expect(savedEncounters().find((e) => e.id === 'watch')!.combatants).toEqual([]);
  });

  it('with the builder open on an encounter: edits its copy, not the saved encounter', async () => {
    openCampaign({ encounters: [ambush(), watch()] });
    const editTemplates = vi.fn();
    registerBuilderDraft({ encounterId: 'watch', editTemplates });

    await removeNpcEverywhere(captain);

    expect(savedIds()).toEqual(['ambush']);
    expect(editTemplates).toHaveBeenCalledTimes(1);
    const edit = editTemplates.mock.calls[0]![0] as (
      ts: CombatantTemplate[],
    ) => CombatantTemplate[];
    expect(edit([row('t3', byRecord), row('t9', goblin)]).map((t) => t.id)).toEqual(['t9']);
    expect(window.trifold.npcs.remove).toHaveBeenCalledWith('n1');
  });

  it('keeps a stat block another NPC shares, and the rows that use it as a record', async () => {
    const twin = { ...captain, id: 'n2', name: 'Copper Ward sergeant' } as NPC;
    openCampaign({ encounters: [ambush(), watch()], npcs: [captain, twin] });

    await removeNpcEverywhere(captain);

    expect(savedIds()).toEqual(['ambush']);
    expect(window.trifold.npcs.remove).toHaveBeenCalledWith('n1');
    expect(window.trifold.homebrew.remove).not.toHaveBeenCalled();
  });

  it('never deletes a stat block from the SRD', async () => {
    const srdBased = {
      ...captain,
      recordRef: { recordId: 'srd:goblin', sourceId: 'srd', key: 'goblin', edition: '2024' },
    } as NPC;
    openCampaign({ encounters: [quiet()], npcs: [srdBased] });

    await removeNpcEverywhere(srdBased);

    // Rows holding the plain Goblin are not this NPC's.
    expect(window.trifold.encounters.save).not.toHaveBeenCalled();
    expect(window.trifold.homebrew.remove).not.toHaveBeenCalled();
    expect(window.trifold.npcs.remove).toHaveBeenCalledWith('n1');
  });

  it('does nothing with no campaign open', async () => {
    useCampaignStore.setState({ current: null });
    await removeNpcEverywhere(captain);
    expect(window.trifold.npcs.remove).not.toHaveBeenCalled();
    expect(window.trifold.encounters.save).not.toHaveBeenCalled();
  });
});

describe('refreshNpcRows', () => {
  const record = {
    id: creatureId,
    kind: 'monster',
    data: { xp: 450, cr: '2', type: 'humanoid', hp: { average: 33 }, ac: { value: 16 } },
  } as unknown as MonsterRecord;
  const oldCache = { xp: 100, cr: '1/2', type: 'humanoid', hp: 30, ac: 12 };
  // The NPC's own HP (30) comes before the stat block's average (33).
  const newCache = { xp: 450, cr: '2', type: 'humanoid', hp: 30, ac: 16 };

  const ambush = () => encounter('ambush', [row('t1', byNpc, oldCache), row('t2', goblin)]);
  const watch = () => encounter('watch', [row('t3', byNpc, oldCache)]);
  const quiet = () => encounter('quiet', [row('t4', goblin)]);

  it('with no fight loaded and no builder open: saves each encounter holding the NPC', async () => {
    openCampaign({ encounters: [ambush(), watch(), quiet()] });

    await refreshNpcRows(captain, record);

    expect(savedIds()).toEqual(['ambush', 'watch']);
    const [a, w] = savedEncounters();
    expect(a!.combatants[0]!.cache).toEqual(newCache);
    expect(a!.combatants[1]).toEqual(row('t2', goblin));
    expect(w!.combatants[0]!.cache).toEqual(newCache);
  });

  it('with the fight loaded: leaves that encounter for the fight to save', async () => {
    openCampaign({ encounters: [ambush(), watch()] });
    useCombatStore.setState({
      encounterId: 'ambush',
      state: fightState([fighter('d1', byNpc)]),
    });

    await refreshNpcRows(captain, record);

    expect(savedIds()).toEqual(['watch']);
  });

  it('with the builder open: edits its copy and does not save that encounter', async () => {
    openCampaign({ encounters: [ambush(), watch()] });
    const editTemplates = vi.fn();
    registerBuilderDraft({ encounterId: 'watch', editTemplates });

    await refreshNpcRows(captain, record);

    expect(savedIds()).toEqual(['ambush']);
    expect(editTemplates).toHaveBeenCalledTimes(1);
    const edit = editTemplates.mock.calls[0]![0] as (
      ts: CombatantTemplate[],
    ) => CombatantTemplate[];
    const rows = [row('t3', byNpc, oldCache), row('t8', goblin)];
    const next = edit(rows);
    expect(next[0]!.cache).toEqual(newCache);
    expect(next[1]).toBe(rows[1]);
    // A copy with no row for the NPC comes back as it was.
    const none = [row('t8', goblin)];
    expect(edit(none)).toBe(none);
  });

  it('an NPC with no stat block gives its rows only its own HP', async () => {
    openCampaign({ encounters: [watch()] });
    await refreshNpcRows(captain, null);
    expect(savedEncounters()[0]!.combatants[0]!.cache).toEqual({
      xp: 0,
      cr: '',
      type: '',
      hp: 30,
      ac: 10,
    });
  });
});
