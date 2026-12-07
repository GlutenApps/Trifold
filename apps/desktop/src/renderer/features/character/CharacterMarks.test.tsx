import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JoinedSummary } from '@trifold/api';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { CharactersPage } from './CharactersPage';
import { SheetView } from './SheetView';

const now = '2026-11-23T00:00:00.000Z';
const greyford = { campaignId: 'g1', name: 'Greyford' };

const character = (id: string, name: string, extra: Partial<Character> = {}): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id,
  name,
  kind: 'external',
  edition: '2024',
  numbers: {
    classText: 'Bard 4',
    level: 4,
    maxHp: 27,
    ac: 14,
    initiativeBonus: 2,
    speed: 30,
    passives: { perception: 12, insight: 13, investigation: 10 },
    saves: {},
  },
  notes: '',
  createdAt: now,
  updatedAt: now,
  ...extra,
});

const joined = (sheets: JoinedSummary['sheets'] = []): JoinedSummary => ({
  campaignId: 'g1',
  campaignName: 'Greyford',
  displayName: 'Sam',
  sheets,
  joinedAt: now,
  lastLiveAt: null,
  openedAt: null,
  claimed: true,
});

/** The names of the cards, in order. */
const cards = () =>
  screen.queryAllByTestId('character-row').map((r) => r.querySelector('strong')?.textContent);

beforeEach(() => {
  useCharacterStore.setState({
    characters: [],
    loaded: false,
    openId: null,
    error: null,
    skipped: { newer: 0, unreadable: 0 },
  });
  useJoinedStore.setState({ current: null, joined: [] });
  vi.mocked(window.trifold.characters.skipped).mockResolvedValue({ newer: 0, unreadable: 0 });
  vi.mocked(window.trifold.characters.save).mockImplementation(async (c) => c);
  vi.mocked(window.trifold.joined.linkCharacter).mockClear();
  vi.mocked(window.trifold.joined.list).mockResolvedValue([joined()]);
  vi.mocked(window.trifold.campaigns.list).mockResolvedValue([]);
});

describe('Library › Characters, the campaign at a glance (ADR 0091)', () => {
  it('leads each card with its campaign, muted when the Library no longer has it, and none for No campaign', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      character('a', 'Ash', { campaign: greyford }),
      character('b', 'Bree', { campaign: { campaignId: 'gone', name: 'Old Marsh' } }),
      character('c', 'Cole'),
    ]);
    render(<CharactersPage />);
    await waitFor(() => expect(cards()).toEqual(['Ash', 'Bree', 'Cole']));
    const [ash, bree, cole] = screen.getAllByTestId('character-row');
    await waitFor(() => expect(within(bree!).getByTestId('campaign-pill')).toHaveClass('missing'));
    expect(within(ash!).getByTestId('campaign-pill')).toHaveTextContent('Greyford');
    expect(within(ash!).getByTestId('campaign-pill')).not.toHaveClass('missing');
    expect(within(bree!).getByTestId('campaign-pill')).toHaveAttribute(
      'title',
      'Old Marsh: not in this Library any more',
    );
    expect(within(cole!).queryByTestId('campaign-pill')).toBeNull();
  });

  it('filters by campaign and by name once there are more than eight characters', async () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      character(`k${i}`, `Hero ${i + 1}`, { campaign: greyford }),
    );
    vi.mocked(window.trifold.characters.list).mockResolvedValue([...many, character('x', 'Wren')]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    const filters = await screen.findByRole('group', { name: 'Filter characters' });
    await user.selectOptions(within(filters).getByRole('combobox', { name: 'Campaign' }), '');
    expect(cards()).toEqual(['Wren']);
    expect(within(filters).getByRole('status')).toHaveTextContent('1 of 9');
    await user.click(within(filters).getByRole('button', { name: 'Clear filters' }));
    expect(cards()).toHaveLength(9);
    await user.type(within(filters).getByRole('searchbox', { name: 'Find a character' }), 'hero 1');
    expect(cards()).toEqual(['Hero 1']);
  });

  it('shows no filter row for a short list with nothing archived', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([character('a', 'Ash')]);
    render(<CharactersPage />);
    await screen.findByTestId('character-row');
    expect(screen.queryByRole('group', { name: 'Filter characters' })).toBeNull();
  });
});

describe('Dead and Archived on the card (ADR 0091)', () => {
  it('marks a character dead by hand, sorts it after the living, and marks it alive again', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      character('a', 'Ash'),
      character('b', 'Bree'),
    ]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark Ash dead' }));
    expect(cards()).toEqual(['Bree', 'Ash']);
    const ash = screen.getAllByTestId('character-row')[1]!;
    expect(within(ash).getByText('dead')).toBeInTheDocument();
    const alive = within(ash).getByRole('button', { name: 'Mark Ash alive' });
    expect(alive).toHaveAttribute('aria-pressed', 'true');
    await user.click(alive);
    expect(cards()).toEqual(['Ash', 'Bree']);
  });

  it('hides an archived character until Show archived is ticked', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      character('a', 'Ash'),
      character('b', 'Bree'),
    ]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Archive Bree' }));
    expect(cards()).toEqual(['Ash']);
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(cards()).toEqual(['Ash', 'Bree']);
    const bree = screen.getAllByTestId('character-row')[1]!;
    expect(within(bree).getByText('archived')).toBeInTheDocument();
    await user.click(within(bree).getByRole('button', { name: 'Unarchive Bree' }));
    // Nothing archived: the box goes.
    expect(screen.queryByRole('checkbox', { name: 'Show archived' })).toBeNull();
  });

  it('asks before archiving a character that is the sheet at a table, then takes it off', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      character('a', 'Ash', { campaign: greyford }),
    ]);
    useJoinedStore.setState({ joined: [joined([{ pcId: 'p1', characterId: 'a' }])] });
    vi.mocked(window.trifold.joined.list).mockResolvedValue([
      joined([{ pcId: 'p1', characterId: 'a' }]),
    ]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Archive Ash' }));
    expect(
      screen.getByText('Ash is your sheet at Greyford. Archiving takes Ash off the table.'),
    ).toBeInTheDocument();
    expect(window.trifold.joined.linkCharacter).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() =>
      expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('g1', 'p1', null),
    );
    await waitFor(() => expect(cards()).toEqual([]));
    expect(useCharacterStore.getState().characters[0]!.archived).toBe(true);
  });
});

describe('Dead in the turn bar (ADR 0091)', () => {
  /** The sheet as the store has it now, so the mark's change shows. */
  function Live({ id }: { id: string }) {
    const c = useCharacterStore((s) => s.characters.find((x) => x.id === id));
    return c ? (
      <SheetView character={c} away={{ heldAt: null }} resources={{ onChange: () => {} }} />
    ) : null;
  }

  it('shows Dead at 0 HP without a save rolled, and keeps it, with Mark alive, whatever the HP does', async () => {
    const down: Character = {
      ...character('t', 'Tamsin', { kind: 'trifold' }),
      sheet: { ...blankSheet(), status: { currentHp: 0 } },
    };
    useCharacterStore.setState({ characters: [down], loaded: true });
    const user = userEvent.setup();
    render(<Live id="t" />);
    const saves = screen.getByRole('group', { name: 'Death saves' });
    expect(saves).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark Tamsin dead' }));
    const mark = screen.getByRole('group', { name: 'Dead' });
    expect(within(mark).getByRole('status')).toHaveTextContent('Dead');
    // Healed: the mark stays; bringing a character back is the GM's ruling.
    useCharacterStore.getState().change('t', {
      sheet: { ...blankSheet(), status: { currentHp: 5 } },
    });
    await user.click(await screen.findByRole('button', { name: 'Mark alive' }));
    expect(screen.queryByRole('group', { name: 'Dead' })).toBeNull();
    expect(useCharacterStore.getState().characters[0]!.dead).toBe(false);
  });

  it('shows nothing above 0 HP', () => {
    const up: Character = {
      ...character('t', 'Tamsin', { kind: 'trifold' }),
      sheet: { ...blankSheet(), status: { currentHp: 3 } },
    };
    useCharacterStore.setState({ characters: [up], loaded: true });
    render(<Live id="t" />);
    expect(screen.queryByRole('group', { name: 'Dead' })).toBeNull();
  });
});
