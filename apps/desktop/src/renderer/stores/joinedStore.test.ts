import type { CampaignBundle, JoinedSummary } from '@trifold/api';
import { describe, expect, it, vi } from 'vitest';
import { useCampaignStore } from './campaignStore';
import { useJoinedStore } from './joinedStore';

describe('joinedStore.openCampaign', () => {
  it('opens no player console beside a GM campaign whose close failed (stores-styles#12)', async () => {
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', name: 'Sunken Keep', slug: 'sunken-keep' },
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
      } as unknown as CampaignBundle,
      error: null,
    });
    useJoinedStore.setState({
      current: null,
      joined: [{ campaignId: 'J1', campaignName: 'Greyford' } as unknown as JoinedSummary],
    });
    vi.mocked(window.trifold.campaigns.close).mockRejectedValueOnce(new Error('disk full'));
    await useJoinedStore.getState().openCampaign('J1');
    expect(useCampaignStore.getState().current?.campaign.id).toBe('c1');
    expect(useCampaignStore.getState().error).toBe('disk full');
    expect(useJoinedStore.getState().current).toBeNull();
  });
});
