import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerPackInfo } from '@trifold/api';
import { formatDate } from '../../format';
import { useJoinedStore } from '../../stores/joinedStore';
import { JoinCampaignPanel } from './JoinCampaignPanel';

describe('Join a campaign from a file', () => {
  const pack: PlayerPackInfo = {
    path: 'C:\\Downloads\\Greyford (players).trifold-players',
    campaignId: 'C1',
    campaignName: 'Greyford',
    records: 3,
    createdAt: '2026-11-20T12:00:00.000Z',
    sourcesNotIncluded: ['Big compendium'],
    joined: false,
    older: false,
  };

  beforeEach(() => {
    useJoinedStore.setState({ joined: [], tables: [], searching: false });
    vi.mocked(window.trifold.joined.openPack).mockReset();
  });

  it('opens a pack, asks the name the GM will see, and joins', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.joined.choosePack).mockResolvedValue(pack);
    vi.mocked(window.trifold.joined.openPack).mockResolvedValue({
      ok: true,
      records: 3,
      campaign: {
        campaignId: 'C1',
        campaignName: 'Greyford',
        displayName: 'Sam',
        characterId: null,
        joinedAt: '2026-11-23T00:00:00.000Z',
        lastLiveAt: null,
        openedAt: null,
        claimed: false,
      },
    });
    const onClose = vi.fn();
    render(<JoinCampaignPanel onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Open a player pack…' }));
    const step = await screen.findByTestId('join-from-pack');
    expect(step).toHaveTextContent('Join Greyford from a file');
    // The pack's date in the app's own form, the month as a word.
    expect(step).toHaveTextContent(`3 records your GM shares, from ${formatDate(pack.createdAt)}.`);
    expect(screen.getByTestId('pack-not-included')).toHaveTextContent(
      'Not in the file: Big compendium.',
    );
    await user.type(screen.getByRole('textbox', { name: 'Your name at the table' }), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(window.trifold.joined.openPack).toHaveBeenCalledWith(pack.path, 'Sam');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('will not use a pack older than what the player holds', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.joined.choosePack).mockResolvedValue({
      ...pack,
      joined: true,
      older: true,
    });
    render(<JoinCampaignPanel onClose={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Open a player pack…' }));
    expect(await screen.findByTestId('join-from-pack')).toHaveTextContent(
      'Update Greyford from a file',
    );
    // A notice, not an error: amber text, and the Update button is what stops it.
    expect(screen.getByRole('note')).toHaveTextContent('You already have newer content');
    expect(screen.getByRole('note')).toHaveClass('warn-text');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled();
    expect(screen.queryByRole('textbox', { name: 'Your name at the table' })).toBeNull();
  });

  it('shows a pack that cannot be read as an error banner until it is dismissed', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.joined.choosePack).mockRejectedValue(new Error('Not a player pack'));
    render(<JoinCampaignPanel onClose={() => undefined} />);
    await user.click(screen.getByRole('button', { name: 'Open a player pack…' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not a player pack');
    expect(alert).toHaveClass('banner', 'error');
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
