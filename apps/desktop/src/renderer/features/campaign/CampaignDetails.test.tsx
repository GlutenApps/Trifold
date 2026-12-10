import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import { Campaign } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { CampaignDetails } from './CampaignDetails';

// The SRD's classes, without its subclasses (which are class records too).
vi.mock('../character/classDefinitions', () => ({
  classDefinitions: async (edition: string) => ({
    classes:
      edition === '2024'
        ? Array.from({ length: 12 }, (_, i) => ({ name: `Class ${i}`, sourceId: 'srd-2024' }))
        : [],
    subclasses: [],
  }),
}));

/** A campaign's Edit details (ADR 0086): name, rules and Player Character Content. */

const now = '2026-12-04T00:00:00.000Z';
const base = Campaign.parse({
  schemaVersion: 2,
  id: 'c1',
  name: 'Sunken Keep',
  slug: 'sunken-keep',
  createdAt: now,
  updatedAt: now,
  settings: { shared: { bookKeys: ['book-a'], homebrewIds: ['h1', 'h2'] } },
});

const onChangeSharing = vi.fn();

/** The panel, re-rendered from the store as the campaign page does. */
function Details() {
  const campaign = useCampaignStore((s) => s.current!.campaign);
  return (
    <CampaignDetails campaign={campaign} onChangeSharing={onChangeSharing} onClose={() => {}} />
  );
}

beforeEach(() => {
  onChangeSharing.mockReset();
  const bundle = { campaign: base, scenes: [], pcs: [], npcs: [], notes: [], sessions: [] };
  useCampaignStore.setState({ current: bundle as unknown as CampaignBundle, error: null });
  // Share it too reads the open campaign again.
  vi.mocked(window.trifold.campaigns.current).mockImplementation(
    async () => useCampaignStore.getState().current,
  );
  vi.mocked(window.trifold.campaigns.update).mockImplementation(async (patch) => ({
    ...useCampaignStore.getState().current!.campaign,
    ...patch,
  }));
  vi.mocked(window.trifold.books.list).mockResolvedValue([
    { key: 'book-a', name: 'Book A', unnamed: false, off: false, counts: { feat: 4 } },
    { key: 'book-b', name: 'Book B', unnamed: false, off: false, counts: { class: 2, spell: 9 } },
    { key: 'book-off', name: 'Book Off', unnamed: false, off: true, counts: {} },
  ] as never);
  vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
    rows: [],
    total:
      q.sourceIds?.[0] === 'srd-2024'
        ? ({ class: 24, species: 9, background: 4 }[q.kind as string] ?? 1)
        : 0,
    tookMs: 0,
  }));
  vi.mocked(window.trifold.books.share).mockClear();
});

const campaign = () => useCampaignStore.getState().current!.campaign;

describe('Edit details', () => {
  it('renames the campaign and sets its rules', async () => {
    const user = userEvent.setup();
    render(<Details />);
    const name = screen.getByRole('textbox', { name: 'Campaign name' });
    await user.clear(name);
    await user.type(name, 'The Drowned Keep{Enter}');
    await waitFor(() => expect(campaign().name).toBe('The Drowned Keep'));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Rules' }), '2014');
    await waitFor(() => expect(campaign().preferredEdition).toBe('2014'));
    await user.click(screen.getByRole('checkbox', { name: /Include legacy options/ }));
    await waitFor(() => expect(campaign().allowLegacy).toBe(false));
  });

  it('counts what is shared, and sends Change sharing to its tab', async () => {
    const user = userEvent.setup();
    render(<Details />);
    expect(screen.getByTestId('campaign-shared-line')).toHaveTextContent(
      '1 book and 2 homebrew records shared with players.',
    );
    await user.click(screen.getByRole('button', { name: 'Change sharing' }));
    expect(onChangeSharing).toHaveBeenCalled();
  });

  it('reads an older campaign as the default, and saves a change', async () => {
    const user = userEvent.setup();
    render(<Details />);
    expect(
      screen.getByRole('radio', { name: /Shared content and players’ own content/ }),
    ).toBeChecked();
    await user.click(
      screen.getByRole('radio', { name: /Shared content, players’ own content and homebrew/ }),
    );
    await waitFor(() =>
      expect(campaign().settings.characterContent?.mode).toBe('sharedOwnHomebrew'),
    );
    // Approve automatically (ADR 0086): off until the GM turns it on, and then on the setting.
    const auto = screen.getByRole('checkbox', { name: /Approve automatically/ });
    expect(auto).not.toBeChecked();
    await user.click(auto);
    await waitFor(() =>
      expect(campaign().settings.characterContent?.approveAutomatically).toBe(true),
    );
  });

  it('lists the books to build from, with what they give and what a character would lack', async () => {
    const user = userEvent.setup();
    render(<Details />);
    await user.click(screen.getByRole('radio', { name: /Only these books/ }));
    const list = within(await screen.findByRole('list', { name: 'Books to build from' }));
    // The SRDs, the Library's books that are on, and the GM's shared homebrew.
    expect(list.getAllByRole('checkbox').map((c) => c.parentElement?.textContent)).toEqual([
      'SRD 5.2.1',
      'SRD 5.1',
      'Book A',
      'Book B',
      'Shared homebrew',
    ]);
    expect(screen.getByRole('note')).toHaveTextContent('Pick at least one book');

    await user.click(list.getByRole('checkbox', { name: 'Book B' }));
    expect(screen.getByTestId('content-gives')).toHaveTextContent(
      'This list gives 2 classes, 0 species, 0 backgrounds, 0 feats and 9 spells.',
    );
    expect(screen.getByRole('note')).toHaveTextContent(
      'Players can’t finish a character from this list: it has no species and background.',
    );
    // Book B is not shared with this campaign's players: Share it too.
    expect(list.getByText('not shared')).toBeInTheDocument();
    await user.click(list.getByRole('button', { name: 'Share it too' }));
    expect(window.trifold.books.share).toHaveBeenCalledWith(['book-b'], 'c1', true);

    await user.click(list.getByRole('checkbox', { name: 'SRD 5.2.1' }));
    await waitFor(() =>
      expect(screen.getByTestId('content-gives')).toHaveTextContent('This list gives 14 classes'),
    );
    expect(screen.queryByRole('note')).toBeNull();
    expect(campaign().settings.characterContent).toMatchObject({
      mode: 'onlyBooks',
      books: [
        { kind: 'book', key: 'book-b', name: 'Book B' },
        { kind: 'srd', key: 'srd-2024', name: 'SRD 5.2.1' },
      ],
    });
    await user.click(screen.getByRole('checkbox', { name: 'Let players ask for anything else' }));
    await waitFor(() => expect(campaign().settings.characterContent?.letPlayersAsk).toBe(true));
  });
});
