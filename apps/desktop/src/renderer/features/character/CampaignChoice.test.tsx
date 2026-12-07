import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignSummary, JoinedSummary } from '@trifold/api';
import type { Character } from '@trifold/schema';
import { useJoinedStore } from '../../stores/joinedStore';
import { CampaignChoice } from './CampaignChoice';

/** Campaign, in the sheet's edit state (ADR 0091): the one campaign a character is in. */
const running = [
  { id: 'K1', name: 'Copper Ward', slug: 'k1', pcCount: 0, encounterCount: 0 },
] as CampaignSummary[];
const joined = (characterId: string | null): JoinedSummary[] =>
  [
    {
      campaignId: 'J1',
      campaignName: 'Greyford',
      sheets: characterId ? [{ pcId: 'P1', characterId }] : [],
    },
  ] as JoinedSummary[];

function choose(campaign: Character['campaign'], { linked = false }: { linked?: boolean } = {}) {
  const onChange = vi.fn();
  const list = joined(linked ? 'C1' : null);
  vi.mocked(window.trifold.campaigns.list).mockResolvedValue(running);
  vi.mocked(window.trifold.joined.list).mockResolvedValue(list);
  useJoinedStore.setState({ joined: list });
  render(
    <CampaignChoice
      character={{ id: 'C1', name: 'Ash', ...(campaign ? { campaign } : {}) }}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe('CampaignChoice', () => {
  beforeEach(() => {
    vi.mocked(window.trifold.joined.linkCharacter).mockResolvedValue({} as never);
  });

  it('lists the campaigns played in and run, and No campaign', async () => {
    choose(undefined);
    const select = screen.getByRole('combobox', { name: 'Campaign' });
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['No campaign', 'Greyford', 'Copper Ward']);
    expect(select).toHaveValue('');
  });

  it('moves the character to the campaign picked, with its name kept', async () => {
    const user = userEvent.setup();
    const onChange = choose(undefined);
    const select = screen.getByRole('combobox', { name: 'Campaign' });
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    await user.selectOptions(select, 'Copper Ward');
    expect(onChange).toHaveBeenCalledWith({ campaignId: 'K1', name: 'Copper Ward' });
    await user.selectOptions(select, 'No campaign');
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('keeps a campaign this Library no longer has, by its kept name', async () => {
    choose({ campaignId: 'GONE', name: 'Saltmarsh Road' });
    const select = screen.getByRole('combobox', { name: 'Campaign' });
    expect(
      await within(select).findByRole('option', { name: 'Saltmarsh Road (not in this Library)' }),
    ).toBeInTheDocument();
    expect(select).toHaveValue('GONE');
  });

  it('asks before moving the sheet at a table away, then takes it off that table', async () => {
    const user = userEvent.setup();
    const onChange = choose({ campaignId: 'J1', name: 'Greyford' }, { linked: true });
    const select = screen.getByRole('combobox', { name: 'Campaign' });
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    await user.selectOptions(select, 'Copper Ward');
    expect(onChange).not.toHaveBeenCalled();
    expect(
      screen.getByText('Ash is your sheet at Greyford. Moving takes it off that table.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(window.trifold.joined.linkCharacter).not.toHaveBeenCalled();

    await user.selectOptions(select, 'Copper Ward');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ campaignId: 'K1', name: 'Copper Ward' }),
    );
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('J1', 'P1', null);
  });

  it('stays put and says so when the table cannot be left', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.joined.linkCharacter).mockRejectedValue(new Error('disk full'));
    const onChange = choose({ campaignId: 'J1', name: 'Greyford' }, { linked: true });
    const select = screen.getByRole('combobox', { name: 'Campaign' });
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
    await user.selectOptions(select, 'No campaign');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t take Ash off that table: disk full',
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});
