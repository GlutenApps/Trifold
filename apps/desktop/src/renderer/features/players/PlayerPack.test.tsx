import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceSummary } from '@trifold/api';
import { ExportForPlayers } from './ExportForPlayers';

const source = (id: string, name: string, nonSrd: boolean) =>
  ({ id, name, license: { attribution: null, nonSrd } }) as SourceSummary;

describe('Export for players (ADR 0064)', () => {
  beforeEach(() => vi.mocked(window.trifold.campaigns.exportForPlayers).mockReset());

  it('puts in only what is ticked, warns for user content, and says where the file went', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.exportForPlayers).mockResolvedValue({
      path: 'C:\\Packs\\Greyford (players).trifold-players',
      records: 12,
    });
    render(
      <ExportForPlayers
        sources={[source('S1', 'Big compendium', true), source('S2', 'Open book', false)]}
        books={[{ key: 'tome', name: 'Tome', userContent: true }]}
        collections={[{ id: 'K1', name: 'Core', bookKeys: [], campaignIds: [] }]}
      />,
    );
    expect(screen.queryByRole('note')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Put Tome in the pack' }));
    await user.click(screen.getByRole('checkbox', { name: 'Put Big compendium in the pack' }));
    expect(screen.getByRole('note')).toHaveTextContent(
      'A pack can be passed on and never expires.',
    );
    await user.click(screen.getByRole('checkbox', { name: 'Put Core in the pack' }));
    await user.click(screen.getByRole('button', { name: 'Export for players…' }));
    expect(window.trifold.campaigns.exportForPlayers).toHaveBeenCalledWith({
      sourceIds: ['S1'],
      collectionIds: ['K1'],
      bookKeys: ['tome'],
    });
    expect(await screen.findByTestId('export-players-done')).toHaveTextContent(
      'Saved 12 records to C:\\Packs\\Greyford (players).trifold-players.',
    );
  });

  it('says nothing when the save is cancelled', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.exportForPlayers).mockResolvedValue(null);
    render(<ExportForPlayers sources={[]} collections={[]} />);
    await user.click(screen.getByRole('button', { name: 'Export for players…' }));
    await waitFor(() => expect(window.trifold.campaigns.exportForPlayers).toHaveBeenCalled());
    expect(screen.queryByTestId('export-players-done')).toBeNull();
  });

  it('shows a failed export as an error banner', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.exportForPlayers).mockRejectedValue(new Error('disk full'));
    render(<ExportForPlayers sources={[]} collections={[]} />);
    await user.click(screen.getByRole('button', { name: 'Export for players…' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('disk full');
    expect(alert).toHaveClass('banner', 'error');
    // The beforeEach above hands the mock back, so it is called once more as its cleanup.
    vi.mocked(window.trifold.campaigns.exportForPlayers).mockResolvedValue(null);
  });
});
