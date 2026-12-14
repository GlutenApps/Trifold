import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CampaignBundle } from '@trifold/api';
import type { CompendiumRecord } from '@trifold/schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { goblinWarrior, sampleRecords } from '../../test/fixtures';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { applyScope } from '../encounters/creatureEdits';
import { CreatureEditor } from './CreatureEditor';

vi.mock('../encounters/creatureEdits', async (load) => {
  const real = await load<{ applyScope: (...args: unknown[]) => Promise<void> }>();
  return { ...real, applyScope: vi.fn(real.applyScope) };
});

const records = sampleRecords('srd', '2024');
const goblin = goblinWarrior(records);
// The unsaved copy an Edit opens on, as homebrew.draft makes it.
const copy = { ...goblin, id: 'homebrew:monster:draft', sourceId: 'homebrew' } as CompendiumRecord;
const original = {
  identity: { id: goblin.id, sourceId: goblin.sourceId, key: goblin.key },
  name: goblin.displayName,
};

describe('CreatureEditor', () => {
  beforeEach(() => {
    useCombatStore.setState({ encounterId: null, state: null });
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', name: 'Greyford', slug: 'greyford', settings: {} },
        encounters: [],
        scenes: [],
        pcs: [],
        npcs: [],
      } as unknown as CampaignBundle,
    });
    vi.mocked(window.trifold.homebrew.save).mockImplementation(async (r) => r);
    vi.mocked(window.trifold.compendium.findByKey).mockResolvedValue([]);
  });

  const open = (onSaved = vi.fn()) => {
    render(
      <CreatureEditor
        record={copy}
        own={false}
        original={original}
        origin={{ kind: 'record' }}
        title="Edit Goblin Warrior"
        onCancel={() => undefined}
        onSaved={onSaved}
      />,
    );
    return onSaved;
  };

  it('writes nothing on Save; the step asks where it lives, defaulting to this campaign', async () => {
    const onSaved = open();
    expect(screen.getByRole('heading', { name: 'Edit Goblin Warrior' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(window.trifold.homebrew.save).not.toHaveBeenCalled();

    const step = screen.getByLabelText('Save');
    expect(within(step).getByRole('radio', { name: /This campaign only/ })).toBeChecked();
    // The campaign uses no Goblin Warrior, so there is nowhere else to use it.
    expect(within(step).getByRole('radio', { name: 'Nowhere yet' })).toBeChecked();
    expect(within(step).queryByRole('radio', { name: /Every/ })).toBeNull();

    await userEvent.click(within(step).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const written = vi.mocked(window.trifold.homebrew.save).mock.calls[0]![0];
    expect(written.sourceId).toBe('campaign:greyford');
    expect(written.id).toMatch(/^creature:monster:/);
  });

  it('writes the record once when applying it failed and Confirm is pressed again', async () => {
    const onSaved = open();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const step = screen.getByLabelText('Save');
    vi.mocked(applyScope).mockRejectedValueOnce(new Error('The disk is full.'));
    await userEvent.click(within(step).getByRole('button', { name: 'Confirm' }));
    await screen.findByText(/The disk is full/);
    await userEvent.click(within(step).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(window.trifold.homebrew.save).toHaveBeenCalledTimes(1);
    const calls = vi.mocked(applyScope).mock.calls;
    expect(calls.at(-1)![3]).toEqual(calls.at(-2)![3]);
  });

  it('Back returns to the form, and a taken compendium name blocks Confirm with a free one offered', async () => {
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (_kind, key) =>
      key === 'goblin warrior' ? [goblin] : [],
    );
    const onSaved = open();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(screen.getByRole('button', { name: 'Back to editing' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const step = screen.getByLabelText('Save');
    await userEvent.click(within(step).getByRole('radio', { name: /All campaigns/ }));
    const warning = await within(step).findByRole('alert');
    expect(warning).toHaveTextContent('is already in');
    expect(warning).toHaveClass('banner', 'error');
    expect(within(step).getByRole('button', { name: 'Confirm' })).toBeDisabled();

    await userEvent.click(within(warning).getByRole('button', { name: /Use “Goblin Warrior 2”/ }));
    await waitFor(() => expect(within(step).queryByRole('alert')).toBeNull());
    await userEvent.click(within(step).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const written = vi.mocked(window.trifold.homebrew.save).mock.calls[0]![0];
    expect(written).toMatchObject({ sourceId: 'homebrew', displayName: 'Goblin Warrior 2' });
  });

  it('says so when the name could not be checked against the compendium', async () => {
    vi.mocked(window.trifold.compendium.findByKey).mockRejectedValue(new Error('index closed'));
    open();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const step = screen.getByLabelText('Save');
    await userEvent.click(within(step).getByRole('radio', { name: /All campaigns/ }));
    const alert = await within(step).findByRole('alert');
    expect(alert).toHaveTextContent('Could not check the name: index closed');
    expect(alert).toHaveClass('banner', 'error');
    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(within(step).queryByRole('alert')).toBeNull();
  });
});
