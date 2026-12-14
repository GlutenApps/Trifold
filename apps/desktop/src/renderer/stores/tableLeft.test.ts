import type { CampaignBundle } from '@trifold/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCampaignStore } from './campaignStore';
import { useConcentrationCalls } from './concentrationCallStore';
import { useRollFloatStore } from './rollFloatStore';
import { useRollLogStore } from './rollLogStore';
import { installTableForgetting } from './tableLeft';

const roll = (source: 'pool' | 'table', total: number) => ({
  kind: 'dice' as const,
  label: `${source} ${total}`,
  expression: '1d20',
  total,
  faces: '',
  source,
});

/** An open campaign, with the lists every subscriber reads. */
const bundle = (id: string, name = 'Greyford') =>
  ({
    campaign: { id, name, slug: id },
    ...Object.fromEntries(
      [
        'pcs',
        'adventures',
        'notes',
        'npcs',
        'encounters',
        'scenes',
        'counters',
        'timers',
        'sessions',
      ].map((k) => [k, []]),
    ),
  }) as unknown as CampaignBundle;

let off: () => void;

beforeEach(() => {
  useCampaignStore.setState({ current: null });
  useRollLogStore.setState({ entries: [] });
  off = installTableForgetting();
});

afterEach(() => off());

describe('what a table leaves behind (ADR 0004, ADR 0099)', () => {
  it("drops the last table's rolls, floats and concentration calls when another campaign opens", () => {
    useRollLogStore.getState().add(roll('pool', 12));
    const theirs = useRollLogStore.getState().add({ ...roll('table', 4), actor: 'Tamsin' });
    useRollFloatStore.setState({ floats: [{ by: 'Tamsin', entry: theirs } as never], unseen: 2 });
    useConcentrationCalls.getState().call('ch1', { dc: 12 });
    useCampaignStore.setState({ current: bundle('c2') });
    expect(useRollLogStore.getState().entries.map((e) => e.total)).toEqual([12]);
    expect(useRollFloatStore.getState()).toMatchObject({ floats: [], unseen: 0 });
    expect(useConcentrationCalls.getState().calls).toEqual({});
  });

  it('keeps them while the same campaign stays open', () => {
    useCampaignStore.setState({ current: bundle('c1') });
    useRollLogStore.getState().add(roll('table', 4));
    useCampaignStore.setState({ current: bundle('c1', 'Renamed') });
    expect(useRollLogStore.getState().entries).toHaveLength(1);
  });
});
