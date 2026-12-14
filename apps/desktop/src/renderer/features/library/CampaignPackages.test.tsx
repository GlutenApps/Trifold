import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignPackageInfo, CampaignSummary } from '@trifold/api';
import { useCampaignStore } from '../../stores/campaignStore';
import { CampaignsPage } from './CampaignsPage';

const summary: CampaignSummary = {
  id: 'c1',
  slug: 'sunken-keep',
  name: 'Sunken Keep',
  pcCount: 2,
  encounterCount: 1,
  updatedAt: '2026-09-28T00:00:00.000Z',
};

const file = (existing: CampaignSummary | null): CampaignPackageInfo => ({
  path: 'D:\\Shared\\Sunken Keep.trifold-campaign',
  name: 'Sunken Keep.trifold-campaign',
  sizeBytes: 4096,
  manifest: {
    kind: 'campaign',
    appVersion: '0.1.0',
    librarySchemaVersion: 5,
    campaignSchemaVersion: 1,
    createdAt: '2026-11-07T00:00:00.000Z',
    counts: { campaigns: 1, homebrew: 3, sources: 0 },
    campaign: {
      id: 'c1',
      name: 'Sunken Keep',
      pcs: 0,
      options: { state: 'fresh', party: false, homebrew: true, layout: false },
    },
  },
  existing,
  problem: null,
});

beforeEach(() => {
  useCampaignStore.setState({ campaigns: [summary], current: null, error: null });
});

describe('Export campaign (ADR 0015)', () => {
  it('previews as the options change and exports with them', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.exportPreview).mockResolvedValue({
      pcs: 2,
      homebrew: 7,
      importedRecords: 23,
      art: 4,
    });
    vi.mocked(window.trifold.campaigns.exportTo).mockResolvedValue(
      'D:\\Sunken Keep.trifold-campaign',
    );
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Export Sunken Keep…' }));
    expect(await screen.findByText('Homebrew it uses (7 records)')).toBeInTheDocument();
    expect(screen.getByTestId('export-imported-note')).toHaveTextContent(
      '23 records from imported sources are not included',
    );
    expect(screen.getByTestId('export-art-note')).toHaveTextContent(
      '4 creature pictures from Creature art go with it',
    );

    await user.click(screen.getByRole('radio', { name: 'Fresh start' }));
    await user.click(screen.getByRole('checkbox', { name: 'Party (2 PC cards)' }));
    const fresh = { state: 'fresh', party: false, homebrew: true, layout: false };
    await waitFor(() =>
      expect(window.trifold.campaigns.exportPreview).toHaveBeenLastCalledWith('c1', fresh),
    );
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    await waitFor(() =>
      expect(window.trifold.campaigns.exportTo).toHaveBeenCalledWith('c1', fresh),
    );
    expect(await screen.findByText('Exported to D:\\Sunken Keep.trifold-campaign')).toBeVisible();
  });

  it('shows a failed export as an error banner', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.exportTo).mockRejectedValueOnce(new Error('Access denied'));
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Export Sunken Keep…' }));
    await user.click(await screen.findByRole('button', { name: 'Export…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied');
  });

  it("hides the creatures' XML export for a campaign with none of its own", async () => {
    const user = userEvent.setup();
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Export Sunken Keep…' }));
    await waitFor(() =>
      expect(window.trifold.sources.exportPreview).toHaveBeenCalledWith('campaign:sunken-keep'),
    );
    expect(screen.queryByTestId('creatures-xml')).toBeNull();
  });

  it("exports the campaign's own creatures as compendium XML (ADR 0098)", async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.sources.exportPreview).mockResolvedValue({
      sourceName: 'This campaign',
      written: { monster: 2 },
      leftOut: {},
      userContent: { records: 0, sources: [] },
    });
    vi.mocked(window.trifold.sources.exportXml).mockResolvedValue({
      path: 'D:\\Sunken Keep creatures.xml',
      written: { monster: 2 },
      renamed: 0,
    });
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Export Sunken Keep…' }));
    expect(await screen.findByTestId('creatures-xml')).toHaveTextContent(
      'Its own 2 creatures, as compendium XML for the other apps',
    );
    await user.click(screen.getByRole('button', { name: 'Export creatures as XML…' }));
    expect(window.trifold.sources.exportXml).toHaveBeenCalledWith(
      'campaign:sunken-keep',
      'Sunken Keep creatures',
    );
    expect(await screen.findByTestId('creatures-exported')).toHaveTextContent(
      'Exported 2 monsters to D:\\Sunken Keep creatures.xml.',
    );
  });
});

describe('Import campaign (ADR 0015)', () => {
  it('imports a campaign the Library does not have', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.choosePackage).mockResolvedValue(file(null));
    vi.mocked(window.trifold.campaigns.importPackage).mockResolvedValue({
      campaign: summary,
      mode: 'new',
      homebrewAdded: 3,
      homebrewKept: 0,
      artAdded: 2,
      unresolved: 23,
      skipped: 2,
      safety: null,
    });
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Trifold campaign file' }));
    await user.click(screen.getByRole('button', { name: 'Choose Trifold file…' }));
    expect(await screen.findByTestId('campaign-package')).toHaveTextContent(
      'Sunken Keep · 0 PC cards · fresh start · 3 homebrew records',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(window.trifold.campaigns.importPackage).toHaveBeenCalledWith(
        'D:\\Shared\\Sunken Keep.trifold-campaign',
        'new',
        { characterContent: { mode: 'sharedAndOwn', books: [], letPlayersAsk: false } },
      ),
    );
    expect(await screen.findByTestId('campaign-package-result')).toHaveTextContent(
      'Imported Sunken Keep · 3 homebrew records added · 2 creature pictures added · 23 records this Library does not have · 2 files in the export left out: damaged, or saved by a newer Trifold',
    );
  });

  it('shows a failed import as an error banner', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.choosePackage).mockResolvedValue(file(null));
    vi.mocked(window.trifold.campaigns.importPackage).mockRejectedValueOnce(
      new Error('The file is damaged'),
    );
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Trifold campaign file' }));
    await user.click(screen.getByRole('button', { name: 'Choose Trifold file…' }));
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is damaged');
  });

  it('asks to replace or copy a campaign the Library already has', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.choosePackage).mockResolvedValue(file(summary));
    vi.mocked(window.trifold.campaigns.importPackage).mockResolvedValue({
      campaign: summary,
      mode: 'replace',
      homebrewAdded: 0,
      homebrewKept: 1,
      artAdded: 0,
      unresolved: 0,
      skipped: 0,
      safety: '2026-11-07-120000-pre-restore.zip',
    });
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Trifold campaign file' }));
    await user.click(screen.getByRole('button', { name: 'Choose Trifold file…' }));
    expect(await screen.findByText(/This Library already has Sunken Keep/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Import as a copy' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Replace…' }));
    expect(window.trifold.campaigns.importPackage).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    await waitFor(() =>
      expect(window.trifold.campaigns.importPackage).toHaveBeenCalledWith(
        'D:\\Shared\\Sunken Keep.trifold-campaign',
        'replace',
        { characterContent: { mode: 'sharedAndOwn', books: [], letPlayersAsk: false } },
      ),
    );
    expect(await screen.findByTestId('campaign-package-result')).toHaveTextContent(
      'Replaced Sunken Keep · 1 homebrew record already here kept as they were · a backup was written first',
    );
  });

  it('explains a file it will not import', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.choosePackage).mockResolvedValue({
      ...file(null),
      problem: 'This is a Library backup; restore it from Settings › Backups',
    });
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Trifold campaign file' }));
    await user.click(screen.getByRole('button', { name: 'Choose Trifold file…' }));
    expect(await screen.findByTestId('campaign-package')).toHaveTextContent('Library backup');
    expect(screen.getByRole('alert')).toHaveClass('banner', 'error');
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Player Character Content on import (ADR 0086)', () => {
  const carrying = (): CampaignPackageInfo => {
    const f = file(null);
    return {
      ...f,
      manifest: {
        ...f.manifest!,
        campaign: {
          ...f.manifest!.campaign!,
          characterContent: {
            mode: 'onlyBooks',
            books: [
              { kind: 'srd', key: 'srd-2024', name: 'SRD 5.2.1' },
              { kind: 'book', key: 'book-b', name: 'Book B' },
            ],
            letPlayersAsk: false,
          },
          sharedBooks: [
            { key: 'book-a', name: 'Book A' },
            { key: 'book-c', name: 'Book C' },
          ],
        },
      },
    };
  };

  it('shows the file’s setting to keep or change, and names the books this Library lacks', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.books.list).mockResolvedValue([
      { key: 'book-a', name: 'Book A', unnamed: false, off: false, counts: {} } as never,
    ]);
    vi.mocked(window.trifold.campaigns.choosePackage).mockResolvedValue(carrying());
    vi.mocked(window.trifold.campaigns.importPackage).mockResolvedValue({
      campaign: summary,
      mode: 'new',
      homebrewAdded: 0,
      homebrewKept: 0,
      artAdded: 0,
      unresolved: 0,
      skipped: 0,
      safety: null,
    });
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Trifold campaign file' }));
    await user.click(screen.getByRole('button', { name: 'Choose Trifold file…' }));
    expect(await screen.findByRole('radio', { name: /Only these books/ })).toBeChecked();
    expect(await screen.findByTestId('import-missing-listed')).toHaveTextContent(
      'Players can’t build from Book B until it is in your Library.',
    );
    expect(screen.getByTestId('import-missing-shared')).toHaveTextContent(
      'Shared with players, but not in your Library: Book C. It is shared once you import it.',
    );
    // Kept as the file has it, or changed: the change goes with the import.
    await user.click(screen.getByRole('radio', { name: /Shared content only/ }));
    expect(screen.queryByTestId('import-missing-listed')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(window.trifold.campaigns.importPackage).toHaveBeenCalledWith(
        'D:\\Shared\\Sunken Keep.trifold-campaign',
        'new',
        {
          characterContent: expect.objectContaining({ mode: 'sharedOnly' }),
        },
      ),
    );
  });
});
