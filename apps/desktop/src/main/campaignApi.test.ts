import { describe, expect, it, vi } from 'vitest';
import { importCampaignXml } from './campaign/importCampaign';
import { createCampaignApi } from './campaignApi';
import type { LibrarySession } from './library/session';
import { testLogger } from './test/support';

vi.mock('electron', () => ({ app: {}, dialog: {} }));
vi.mock('./campaign/importCampaign', () => ({ importCampaignXml: vi.fn() }));

function api() {
  const sourcesChanged = vi.fn();
  const session = {
    require: () => ({ store: {}, sources: {}, index: {} }),
    requireCampaigns: () => ({}),
  } as unknown as LibrarySession;
  return { sourcesChanged, ...createCampaignApi(session, testLogger(), sourcesChanged) };
}

describe('importing a campaign XML file', () => {
  it('says the sources changed: its stat blocks came in as a file of their own', async () => {
    const { campaigns, sourcesChanged } = api();
    vi.mocked(importCampaignXml).mockResolvedValueOnce({ campaignId: 'K1' } as never);
    await campaigns.importXml('C:/files/party.xml', 'merge');
    expect(sourcesChanged).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the import failed', async () => {
    const { campaigns, sourcesChanged } = api();
    vi.mocked(importCampaignXml).mockRejectedValueOnce(new Error('not a campaign file'));
    await expect(campaigns.importXml('C:/files/notes.xml', 'merge')).rejects.toThrow();
    expect(sourcesChanged).not.toHaveBeenCalled();
  });
});
