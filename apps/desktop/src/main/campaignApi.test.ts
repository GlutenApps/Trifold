import { describe, expect, it, vi } from 'vitest';
import { importCampaignXml } from './campaign/importCampaign';
import { sweepUnusedMedia } from './campaign/unusedMedia';
import { createCampaignApi } from './campaignApi';
import type { LibrarySession } from './library/session';
import { testLogger } from './test/support';

vi.mock('electron', () => ({ app: {}, dialog: {} }));
vi.mock('./campaign/importCampaign', () => ({ importCampaignXml: vi.fn() }));
vi.mock('./campaign/unusedMedia', () => ({
  sweepUnusedMedia: vi.fn(async () => ({ removed: [], bytes: 0 })),
  sweptLine: () => '',
}));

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

/** The API over a repository of one campaign, with what it was asked kept. */
function withCampaign() {
  const campaign: Record<string, unknown> = { id: 'K1', slug: 'greyford', name: 'Greyford' };
  const repo = {
    open: vi.fn(async () => ({ campaign })),
    slugFor: vi.fn(async () => 'greyford'),
    updateCampaignOf: vi.fn(async (_slug: string, change: () => Record<string, unknown>) => {
      Object.assign(campaign, change());
    }),
  };
  const store = { updateSettings: vi.fn(async () => undefined), getSettings: () => ({}) };
  const session = {
    requireCampaigns: () => repo,
    requireStore: () => store,
  } as unknown as LibrarySession;
  const logger = testLogger();
  return { campaign, logger, ...createCampaignApi(session, logger, vi.fn()) };
}

describe('opening a campaign (ADR 0100)', () => {
  it('sweeps its unused pictures once a run, and opens even when the sweep fails', async () => {
    const { campaigns, logger } = withCampaign();
    vi.mocked(sweepUnusedMedia).mockClear();
    vi.mocked(sweepUnusedMedia).mockRejectedValueOnce(new Error('a file is locked'));
    await expect(campaigns.open('K1')).resolves.toMatchObject({ campaign: { id: 'K1' } });
    await campaigns.open('K1');
    expect(sweepUnusedMedia).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('a file is locked')),
    );
  });
});

describe('archiving a campaign', () => {
  it('sets the mark, and takes it away again rather than writing false', async () => {
    const { campaigns, campaign } = withCampaign();
    await campaigns.setArchived('K1', true);
    expect(campaign['archived']).toBe(true);
    await campaigns.setArchived('K1', false);
    expect(campaign['archived']).toBeUndefined();
  });
});
