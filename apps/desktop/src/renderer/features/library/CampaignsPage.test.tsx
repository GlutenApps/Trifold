import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignSummary } from '@trifold/api';
import { useCampaignStore } from '../../stores/campaignStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import { CampaignsPage } from './CampaignsPage';
import { formatDate } from '../../format';

const summary: CampaignSummary = {
  id: 'c1',
  slug: 'sunken-keep',
  name: 'Sunken Keep',
  pcCount: 2,
  encounterCount: 1,
  updatedAt: '2026-09-28T00:00:00.000Z',
};

beforeEach(() => {
  useCampaignStore.setState({ campaigns: [summary], current: null, error: null });
});

describe('CampaignsPage delete', () => {
  it('only deletes once DELETE is typed exactly', async () => {
    const user = userEvent.setup();
    window.trifold.campaigns.list = vi.fn(async () => []);
    render(<CampaignsPage />);

    await user.click(screen.getByRole('button', { name: 'Delete Sunken Keep…' }));
    const confirm = screen.getByRole('button', { name: 'Delete campaign' });
    expect(confirm).toBeDisabled();

    const input = screen.getByRole('textbox', { name: 'Type DELETE to delete Sunken Keep' });
    await user.type(input, 'delete');
    expect(confirm).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(window.trifold.campaigns.remove).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'DELETE');
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() => expect(window.trifold.campaigns.remove).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(screen.queryByText('Sunken Keep')).toBeNull());
  });

  it('keeps the campaign when cancelled', async () => {
    const user = userEvent.setup();
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Delete Sunken Keep…' }));
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('button', { name: 'Delete campaign' })).toBeNull();
    expect(window.trifold.campaigns.remove).not.toHaveBeenCalled();
  });
});

describe('CampaignsPage cards', () => {
  it('adds a picture to a campaign, shows it and takes it off', async () => {
    const user = userEvent.setup();
    const cover = 'tokens/cover-01J0000000000000000000COVR.png';
    window.trifold.campaigns.list = vi.fn(async () => [{ ...summary, cover }]);
    const { container } = render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Add a picture of Sunken Keep' }));
    expect(window.trifold.art.setCampaignCover).toHaveBeenCalledWith('c1');
    await waitFor(() =>
      expect(container.querySelector('.card-picture img')).toHaveAttribute(
        'src',
        `trifold-media://library/campaigns/sunken-keep/tokens/${cover.split('/')[1]}`,
      ),
    );
    window.trifold.campaigns.list = vi.fn(async () => [summary]);
    await user.click(screen.getByRole('button', { name: 'Remove the picture of Sunken Keep' }));
    expect(window.trifold.art.removeCampaignCover).toHaveBeenCalledWith('c1');
    await waitFor(() => expect(container.querySelector('.card-picture img')).toBeNull());
  });

  it('exports from the card with the Export icon', async () => {
    const user = userEvent.setup();
    render(<CampaignsPage />);
    const exporting = screen.getByRole('button', { name: 'Export Sunken Keep…' });
    expect(exporting).toHaveAttribute('title', 'Export campaign…');
    await user.click(exporting);
    expect(exporting).toHaveAttribute('aria-expanded', 'true');
  });

  it('duplicates from the card, and the copy joins the list', async () => {
    const user = userEvent.setup();
    const copy = { ...summary, id: 'c2', slug: 'sunken-keep-2', name: 'Sunken Keep (copy)' };
    vi.mocked(window.trifold.campaigns.duplicate).mockResolvedValueOnce(copy);
    window.trifold.campaigns.list = vi.fn(async () => [summary, copy]);
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Duplicate Sunken Keep' }));
    expect(window.trifold.campaigns.duplicate).toHaveBeenCalledWith('c1');
    expect(await screen.findByText('Sunken Keep (copy)')).toBeInTheDocument();
  });

  it('archives a campaign out of the list, and Show archived brings it back (DESIGN.md §6.3)', async () => {
    const user = userEvent.setup();
    const greyford = { ...summary, id: 'c2', slug: 'greyford', name: 'Greyford' };
    useCampaignStore.setState({ campaigns: [summary, greyford] });
    window.trifold.campaigns.list = vi.fn(async () => [
      { ...summary, archived: true as const },
      greyford,
    ]);
    render(<CampaignsPage />);
    // Nothing is archived yet: no Show archived.
    expect(screen.queryByRole('checkbox', { name: 'Show archived' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Archive Sunken Keep' }));
    expect(window.trifold.campaigns.setArchived).toHaveBeenCalledWith('c1', true);
    await waitFor(() => expect(screen.queryByText('Sunken Keep')).toBeNull());
    expect(screen.getByText('Greyford')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(screen.getByText('Sunken Keep')).toBeInTheDocument();
    expect(screen.getByText('archived')).toBeInTheDocument();
    window.trifold.campaigns.list = vi.fn(async () => [summary, greyford]);
    await user.click(screen.getByRole('button', { name: 'Unarchive Sunken Keep' }));
    expect(window.trifold.campaigns.setArchived).toHaveBeenCalledWith('c1', false);
    await waitFor(() => expect(screen.queryByText('archived')).toBeNull());
  });

  it('says when every running campaign is archived, and keeps the open one in view', () => {
    useCampaignStore.setState({ campaigns: [{ ...summary, archived: true }] });
    const { unmount } = render(<CampaignsPage />);
    expect(screen.getByText(/Every campaign you run is archived/)).toBeInTheDocument();
    unmount();
    useCampaignStore.setState({
      current: { campaign: { id: 'c1', name: 'Sunken Keep' }, scenes: [] } as never,
    });
    render(<CampaignsPage />);
    expect(screen.getByText('Sunken Keep')).toBeInTheDocument();
    useCampaignStore.setState({ current: null });
  });

  it('archives a campaign the player plays in, in the Playing list', async () => {
    const user = userEvent.setup();
    const joined = {
      campaignId: 'j1',
      campaignName: 'Mirefen',
      displayName: 'Sam',
      sheets: [],
      joinedAt: '2026-11-23T00:00:00.000Z',
      lastLiveAt: null,
      openedAt: null,
      claimed: false,
    };
    useJoinedStore.setState({ joined: [joined], current: null });
    window.trifold.joined.list = vi.fn(async () => [joined]);
    vi.mocked(window.trifold.joined.setArchived).mockResolvedValueOnce({
      ...joined,
      archived: true,
    });
    render(<CampaignsPage />);
    await screen.findByText('Mirefen');
    await user.click(screen.getByRole('button', { name: 'Archive Mirefen' }));
    expect(window.trifold.joined.setArchived).toHaveBeenCalledWith('j1', true);
    await waitFor(() => expect(screen.queryByText('Mirefen')).toBeNull());
    expect(screen.getByText(/Every campaign you play in is archived/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(screen.getByText('Mirefen')).toBeInTheDocument();
    useJoinedStore.setState({ joined: [] });
  });

  it('says why a duplicate failed', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.duplicate).mockRejectedValueOnce(new Error('Disk full'));
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Duplicate Sunken Keep' }));
    expect(await screen.findByText(/Disk full/)).toBeInTheDocument();
  });
});

describe('CampaignsPage create', () => {
  it('opens on the way the campaign menu asked for, once', async () => {
    const user = userEvent.setup();
    useShellStore.setState({ wantsCreate: 'gm' });
    const { unmount } = render(<CampaignsPage />);
    // The Game Master way is picked, so its file step shows without a click.
    expect(await screen.findByRole('radio', { name: 'Game Master XML' })).toBeChecked();
    expect(useShellStore.getState().wantsCreate).toBeNull();
    unmount();

    // Asked while the page is already showing, with another way picked.
    render(<CampaignsPage />);
    expect(screen.queryByRole('radio', { name: 'Blank campaign' })).toBeNull();
    useShellStore.getState().createCampaign('blank');
    expect(await screen.findByRole('radio', { name: 'Blank campaign' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'New campaign name' })).toBeInTheDocument();

    // Create campaign pressed by hand starts with nothing picked, as before.
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    expect(screen.getByRole('radio', { name: 'Blank campaign' })).not.toBeChecked();
  });

  it('opens one panel with a blank campaign, a Trifold file and a Game Master file', async () => {
    const user = userEvent.setup();
    window.trifold.campaigns.create = vi.fn(async () => {
      throw new Error('not mocked');
    });
    render(<CampaignsPage />);
    expect(screen.queryByRole('textbox', { name: 'New campaign name' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    // Step 1 alone: the three ways in, the first focused, none picked.
    const blank = screen.getByRole('radio', { name: 'Blank campaign' });
    expect(blank).toHaveFocus();
    expect(blank).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Trifold campaign file' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Game Master XML' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'New campaign name' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();

    // The help explains what Game Master is, and only when asked.
    await user.click(screen.getByRole('radio', { name: 'Game Master XML' }));
    expect(screen.queryByTestId('game-master-help')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'What is Game Master?' }));
    expect(screen.getByTestId('game-master-help')).toHaveTextContent('separate app for GMs');

    await user.click(blank);
    const name = screen.getByRole('textbox', { name: 'New campaign name' });
    expect(name).toHaveFocus();
    // Player Character Content comes once there is a name (ADR 0086), the default picked.
    expect(screen.queryByTestId('character-content')).toBeNull();
    await user.type(name, 'Sunken Keep');
    expect(window.trifold.campaigns.create).not.toHaveBeenCalled();
    expect(
      screen.getByRole('radio', { name: /Shared content and players’ own content/ }),
    ).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'What is Player Character Content?' }));
    expect(screen.getByTestId('character-content-help')).toHaveTextContent('character builder');
    await user.click(screen.getByRole('radio', { name: /Shared content only/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(window.trifold.campaigns.create).toHaveBeenCalledWith('Sunken Keep', {
        characterContent: { mode: 'sharedOnly', books: [], letPlayersAsk: false },
      }),
    );
  });

  it('imports Game Master XML: the file chosen and named, then the setting, then Import', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.campaigns.chooseXmlFile).mockResolvedValueOnce(
      'C:\\Exports\\Sunken Keep.xml',
    );
    const importXml = vi.mocked(window.trifold.campaigns.importXml);
    importXml.mockClear();
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.click(screen.getByRole('radio', { name: 'Game Master XML' }));
    expect(screen.queryByTestId('character-content')).toBeNull();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Choose XML file…' }));
    expect(await screen.findByTestId('campaign-xml-picked')).toHaveTextContent(
      'Chosen: Sunken Keep.xml',
    );
    expect(importXml).not.toHaveBeenCalled();
    expect(screen.getByTestId('character-content')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(screen.queryByTestId('campaign-create')).toBeNull();
    await waitFor(() =>
      expect(importXml).toHaveBeenCalledWith('C:\\Exports\\Sunken Keep.xml', 'new', {
        characterContent: expect.objectContaining({ mode: 'sharedAndOwn' }),
      }),
    );
  });

  it('Escape closes the panel', async () => {
    const user = userEvent.setup();
    render(<CampaignsPage />);
    await user.click(screen.getByRole('button', { name: 'Create campaign' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('campaign-create')).toBeNull();
  });
});

describe('CampaignsPage order and filter', () => {
  const many = (n: number): CampaignSummary[] =>
    Array.from({ length: n }, (_, i) => ({
      ...summary,
      id: `c${i + 1}`,
      slug: `c${i + 1}`,
      name: i === 0 ? 'The Lantern at Greyford' : `Campaign ${i + 1}`,
    }));

  it('says when each campaign was opened, or when it changed if it has not been', () => {
    const opened = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    useCampaignStore.setState({
      campaigns: [
        { ...summary, openedAt: opened },
        { ...summary, id: 'c2', name: 'Old Keep' },
      ],
    });
    render(<CampaignsPage />);
    expect(screen.getByText('opened 3 days ago')).toBeInTheDocument();
    expect(screen.getByText(`updated ${formatDate(summary.updatedAt)}`)).toBeInTheDocument();
  });

  it('offers no filter for a short list', () => {
    useCampaignStore.setState({ campaigns: many(8) });
    render(<CampaignsPage />);
    expect(screen.queryByRole('searchbox', { name: 'Filter campaigns' })).toBeNull();
  });

  it('filters a long list by name, and says when nothing matches', async () => {
    const user = userEvent.setup();
    useCampaignStore.setState({ campaigns: many(9) });
    render(<CampaignsPage />);
    const field = screen.getByRole('searchbox', { name: 'Filter campaigns' });
    await user.type(field, 'grey lantern');
    expect(screen.getByText('The Lantern at Greyford')).toBeInTheDocument();
    expect(screen.queryByText('Campaign 2')).toBeNull();
    await user.clear(field);
    await user.type(field, 'nothing like it');
    expect(screen.getByText(/No running campaigns match/)).toBeInTheDocument();
  });
});
