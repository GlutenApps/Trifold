import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import { useCampaignStore } from '../../stores/campaignStore';
import { usePinnedRollsStore } from '../../stores/pinnedRollsStore';
import { useRollFloatStore } from '../../stores/rollFloatStore';
import { useRollLogStore } from '../../stores/rollLogStore';
import { useShellStore } from '../../stores/shellStore';
import { logTableRoll, useTableRollStore } from '../../stores/tableRollStore';
import { DiceRoller } from './DiceRoller';
import { REVEAL_MS } from './RollReveal';

function log(label: string, total: number) {
  useRollLogStore.getState().add({
    kind: 'dice',
    label,
    expression: label,
    total,
    faces: `${label}: ${total}`,
    source: 'pool',
  });
}

describe('DiceRoller: the roll log', () => {
  beforeEach(() => useRollLogStore.getState().clear());

  it('lists rolls oldest first, with the newest marked at the bottom', () => {
    log('1d4', 3);
    log('1d8', 7);
    log('1d12', 11);
    render(<DiceRoller />);
    const rows = within(screen.getByRole('list', { name: 'Roll log' })).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('1d4'),
      expect.stringContaining('1d8'),
      expect.stringContaining('1d12'),
    ]);
    expect(rows[2]).toBe(screen.getByTestId('latest-roll'));
    // The top-of-panel result is gone: the reveal lives only on the newest log row.
    expect(screen.getAllByTestId('roll-reveal')).toHaveLength(1);
  });

  it('does not replay the reveal when the panel opens on an older roll', () => {
    log('1d20', 15);
    const [entry] = useRollLogStore.getState().entries;
    useRollLogStore.setState({ entries: [{ ...entry!, at: Date.now() - REVEAL_MS - 1 }] });
    render(<DiceRoller />);
    const reveal = within(screen.getByTestId('latest-roll')).getByTestId('roll-reveal');
    expect(reveal).toHaveAttribute('data-settled', 'true');
    expect(reveal).toHaveTextContent('15');
  });
});

describe('DiceRoller: pinned rolls', () => {
  beforeEach(() => {
    useRollLogStore.getState().clear();
    usePinnedRollsStore.setState({ fromLog: {}, naming: null, error: null });
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'keep', settings: {} },
        pinnedRolls: [],
        // The stores the pins now sit beside read the open campaign's scenes.
        scenes: [],
      } as unknown as CampaignBundle,
    });
    vi.mocked(window.trifold.pinnedRolls.save).mockClear();
    vi.mocked(window.trifold.pinnedRolls.remove).mockClear();
  });

  it('pins a roll from the log, opens its name, and keeps the name typed', async () => {
    log('4d6kh3', 15);
    render(<DiceRoller />);
    await userEvent.click(screen.getByRole('button', { name: 'Pin 4d6kh3' }));

    const pinned = await screen.findByRole('list', { name: 'Pinned rolls' });
    const name = within(pinned).getByRole('textbox', { name: 'Name for the pinned 4d6kh3 roll' });
    expect(name).toHaveFocus();
    expect(name).toHaveValue('4d6kh3');
    await userEvent.clear(name);
    await userEvent.type(name, "Kael's strength{Enter}");

    expect(within(pinned).getByText("Kael's strength")).toBeInTheDocument();
    expect(within(pinned).getByText('4d6kh3 · 4d6kh3: 15')).toBeInTheDocument();
    expect(window.trifold.pinnedRolls.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Kael's strength", total: 15, faces: '4d6kh3: 15' }),
    );
    // The log row shows it is pinned.
    expect(screen.getByRole('button', { name: 'Pin 4d6kh3' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Clearing the log leaves the pin.
    await userEvent.click(screen.getByRole('button', { name: 'Clear my rolls' }));
    expect(screen.getAllByTestId('pinned-roll')).toHaveLength(1);
  });

  it('unpins after the inline confirm', async () => {
    log('1d20', 20);
    render(<DiceRoller />);
    await userEvent.click(screen.getByRole('button', { name: 'Pin 1d20' }));
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Unpin 1d20' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.getAllByTestId('pinned-roll')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Unpin 1d20' }));
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Unpin 1d20?' })).getByRole('button', {
        name: 'Unpin',
      }),
    );
    expect(window.trifold.pinnedRolls.remove).toHaveBeenCalled();
    expect(screen.queryByRole('list', { name: 'Pinned rolls' })).not.toBeInTheDocument();
  });

  it('shows a typed roll it cannot read as an error banner under the field', async () => {
    render(<DiceRoller />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Dice expression' }), 'lots{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot read "lots".');
    expect(screen.getByRole('alert')).toHaveClass('banner', 'error');
  });

  it('needs an open campaign to pin', () => {
    useCampaignStore.setState({ current: null });
    log('1d6', 4);
    render(<DiceRoller />);
    expect(screen.getByRole('button', { name: 'Pin 1d6' })).toBeDisabled();
  });
});

describe('DiceRoller: Mine and Table (ADR 0099)', () => {
  const table = (by: string, label: string, total: number, mine = false) =>
    logTableRoll(
      { id: `${by}-${label}`, at: Date.now(), by, label, expression: label, total, faces: '' },
      mine,
    );
  const rows = () =>
    within(screen.getByRole('list', { name: 'Roll log' }))
      .getAllByRole('listitem')
      .map((r) => r.textContent);

  beforeEach(() => {
    useRollLogStore.getState().clear();
    useRollFloatStore.setState({ floats: [], logTab: 'mine', highlight: null, unseen: 0 });
    useShellStore.setState({ pop: 'dice', role: 'gm' });
    useTableRollStore.setState({ rollsPrivate: false });
  });

  it('keeps the GM’s own rolls in Mine and the players’ in Table, each cleared on its own', async () => {
    log('2d6', 7);
    table('Wren Ashby', '1d20+3', 15);
    render(<DiceRoller />);
    expect(rows()).toEqual([expect.stringContaining('2d6')]);
    // The player's roll came while Mine showed.
    expect(screen.getByRole('tab', { name: /Table/ })).toHaveTextContent('Table1');
    await userEvent.click(screen.getByRole('tab', { name: /Table/ }));
    expect(screen.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true');
    expect(rows()).toEqual([expect.stringContaining('Wren Ashby')]);
    await userEvent.click(screen.getByRole('button', { name: 'Clear table rolls' }));
    expect(rows()).toEqual(['Rolls your players make at the table land here.']);
    await userEvent.click(screen.getByRole('tab', { name: 'Mine' }));
    expect(rows()).toEqual([expect.stringContaining('2d6')]);
  });

  it('shows a player’s own table rolls in both tabs, and says when the GM keeps rolls apart', async () => {
    useShellStore.setState({ role: 'player' });
    table('Brannoc Hale', '1d20', 12, true);
    table('Wren Ashby', '1d8', 5);
    render(<DiceRoller />);
    expect(rows()).toEqual([expect.stringContaining('Brannoc Hale')]);
    await userEvent.click(screen.getByRole('tab', { name: /Table/ }));
    expect(rows()).toEqual([
      expect.stringContaining('Brannoc Hale'),
      expect.stringContaining('Wren Ashby'),
    ]);
    act(() => useRollLogStore.getState().clear());
    act(() => useTableRollStore.setState({ rollsPrivate: true }));
    expect(rows()).toEqual([
      'Your GM keeps each player’s rolls to themselves: your Table rolls land here.',
    ]);
  });

  it('picks out the roll a float asked for, and turns to Mine for a roll made here', async () => {
    table('Wren Ashby', '1d20', 15);
    table('Wren Ashby', '1d6', 2);
    const asked = useRollLogStore.getState().entries[1]!.id;
    useRollFloatStore.setState({ logTab: 'table', highlight: asked });
    render(<DiceRoller />);
    const picked = within(screen.getByRole('list', { name: 'Roll log' }))
      .getAllByRole('listitem')
      .filter((r) => r.classList.contains('picked'));
    expect(picked.map((r) => r.textContent)).toEqual([expect.stringContaining('1d20')]);
    await userEvent.type(screen.getByRole('textbox', { name: 'Dice expression' }), '1d4{Enter}');
    expect(screen.getByRole('tab', { name: 'Mine' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('latest-roll')).toHaveTextContent('1d4');
  });
});
