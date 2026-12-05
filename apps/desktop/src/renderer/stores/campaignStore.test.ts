import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCampaignStore } from './campaignStore';

const store = () => useCampaignStore.getState();

beforeEach(() => {
  useCampaignStore.setState({ error: null });
});

describe('campaignStore errors', () => {
  it('keeps a failed save on screen through a reload: only Dismiss takes it down', async () => {
    vi.mocked(window.trifold.encounters.save).mockRejectedValueOnce(new Error('disk full'));
    expect(await store().saveEncounter({ id: 'e1' } as never)).toBeNull();
    expect(store().error).toBe('disk full');
    // Panels load the campaign when they open; that used to wipe the message.
    await store().load();
    expect(store().error).toBe('disk full');
    store().clearError();
    expect(store().error).toBeNull();
  });

  it('takes a failed load’s message down when the next load works', async () => {
    vi.mocked(window.trifold.campaigns.list).mockRejectedValueOnce(new Error('no Library'));
    await store().load();
    expect(store().error).toBe('no Library');
    await store().load();
    expect(store().error).toBeNull();
    expect(store().loading).toBe(false);
  });
});
