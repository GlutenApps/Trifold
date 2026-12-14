import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { CampaignCounter, CampaignTimer } from '@trifold/schema';
import { useCampaignStore } from './campaignStore';
import { useCountersStore } from './countersStore';
import { useTimersStore } from './timersStore';

// A failed edit puts the item back as the file holds it and shows the banner, the way
// pinnedRollsStore.rename does: the panel never shows a value that was not saved.

const at = '2026-11-10T12:00:00.000Z';

const counter = (id: string, extra: Partial<CampaignCounter> = {}): CampaignCounter => ({
  schemaVersion: 2,
  id,
  name: 'Torches',
  initial: 6,
  value: 6,
  step: 1,
  order: 0,
  createdAt: at,
  updatedAt: at,
  ...extra,
});

const timer = (id: string, extra: Partial<CampaignTimer> = {}): CampaignTimer => ({
  schemaVersion: 2,
  id,
  name: 'Ritual',
  durationSec: 60,
  chime: true,
  order: 0,
  createdAt: at,
  updatedAt: at,
  ...extra,
});

function seed(counters: CampaignCounter[], timers: CampaignTimer[]) {
  useCampaignStore.setState({
    current: {
      campaign: { schemaVersion: 1, id: 'c1', slug: 'c', name: 'C', settings: {} },
      pcs: [],
      adventures: [],
      notes: [],
      npcs: [],
      encounters: [],
      scenes: [],
      counters,
      timers,
    } as unknown as CampaignBundle,
  });
}

const counters = () => useCampaignStore.getState().current!.counters;
const timers = () => useCampaignStore.getState().current!.timers;
const refuse = vi.fn(async () => {
  throw new Error('The disk is full');
});

describe('a failed counter or timer edit', () => {
  beforeEach(() => {
    refuse.mockClear();
    (window as unknown as { trifold: unknown }).trifold = {
      counters: { save: refuse, move: refuse },
      timers: { save: refuse, move: refuse },
    };
    useCountersStore.setState({ error: null });
    useTimersStore.setState({ error: null, runs: {} });
  });

  it('puts the counter back and shows the error', async () => {
    seed([counter('k1')], []);
    await useCountersStore.getState().edit('k1', { name: 'Rations', initial: 10, step: 2 });
    expect(refuse).toHaveBeenCalled();
    expect(counters()[0]).toEqual(counter('k1'));
    expect(useCountersStore.getState().error).toBe('The disk is full');
  });

  it('puts the timer back after a failed edit', async () => {
    seed([], [timer('t1')]);
    await useTimersStore.getState().edit('t1', { name: 'Collapse', durationSec: 300, chime: true });
    expect(timers()[0]).toEqual(timer('t1'));
    expect(useTimersStore.getState().error).toBe('The disk is full');
  });

  it('puts the chime back after a failed change', async () => {
    seed([], [timer('t1')]);
    await useTimersStore.getState().setChime('t1', false);
    expect(timers()[0]!.chime).toBe(true);
    expect(useTimersStore.getState().error).toBe('The disk is full');
  });

  it('puts a counter back off the TV when showing it fails', async () => {
    seed([counter('k1')], []);
    await useCountersStore.getState().setShowOnTv('k1', true);
    expect(counters()[0]).toEqual(counter('k1'));
    expect(useCountersStore.getState().error).toBe('The disk is full');
  });

  it('puts the order back when a move fails', async () => {
    seed(
      [counter('k1'), counter('k2', { name: 'Rations', order: 1 })],
      [timer('t1'), timer('t2', { name: 'Collapse', order: 1 })],
    );
    await useCountersStore.getState().move('k2', 0);
    expect(counters().map((c) => [c.id, c.order])).toEqual([
      ['k1', 0],
      ['k2', 1],
    ]);
    await useTimersStore.getState().move('t2', 0);
    expect(timers().map((t) => [t.id, t.order])).toEqual([
      ['t1', 0],
      ['t2', 1],
    ]);
    expect(useTimersStore.getState().error).toBe('The disk is full');
  });

  it('puts both timers back when showing one on the TV fails', async () => {
    seed([], [timer('t1', { showOnTv: true }), timer('t2', { order: 1 })]);
    await useTimersStore.getState().setShowOnTv('t2', true);
    expect(timers()).toEqual([timer('t1', { showOnTv: true }), timer('t2', { order: 1 })]);
    expect(useTimersStore.getState().error).toBe('The disk is full');
  });
});
