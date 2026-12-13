import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useMessagesStore } from '../../stores/messagesStore';
import type { RollLogEntry } from '../../stores/rollLogStore';
import { useShellStore } from '../../stores/shellStore';
import { useTableRollStore } from '../../stores/tableRollStore';
import { rollToShare, ShareRollButton } from './ShareRoll';

const entry = (over: Partial<RollLogEntry> = {}): RollLogEntry => ({
  id: 'roll-1',
  at: 0,
  kind: 'dice',
  label: 'Stealth check: 1d20+7',
  expression: '1d20+7',
  total: 19,
  faces: '1d20: 12',
  source: 'table',
  actor: 'Brannoc Hale',
  mine: true,
  tableId: 'table-1',
  ...over,
});

describe('Share on a roll (ADR 0103)', () => {
  afterEach(() => {
    useShellStore.setState({ role: 'gm' });
    useTableRollStore.setState({ send: null });
    useMessagesStore.setState({ campaignId: null, sharing: null });
  });

  it('shares a player’s own rolls only, with the table’s id for a table roll', () => {
    expect(rollToShare(entry(), true)).toEqual({
      label: 'Stealth check: 1d20+7',
      expression: '1d20+7',
      total: 19,
      faces: '1d20: 12',
      tableId: 'table-1',
    });
    // A roll made on the player's computer goes without one, and the table says it is theirs.
    expect(rollToShare(entry({ source: 'pool', tableId: undefined }), true)).not.toHaveProperty(
      'tableId',
    );
    // The GM names who rolled: a player's character, or the GM.
    expect(rollToShare(entry(), false).by).toBe('Brannoc Hale');
    expect(rollToShare(entry({ source: 'pool', actor: undefined }), false).by).toBe('GM');

    useShellStore.setState({ role: 'player' });
    const { rerender } = render(<ShareRollButton entry={entry({ mine: false })} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<ShareRollButton entry={entry()} />);
    // Away from the table there is nobody to share with.
    expect(screen.getByRole('button', { name: 'Share Stealth check: 1d20+7' })).toBeDisabled();
  });

  it('opens Messages with the roll to share', () => {
    useMessagesStore.setState({ campaignId: 'c1' });
    render(<ShareRollButton entry={entry({ source: 'pool', mine: undefined })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Stealth check: 1d20+7' }));
    expect(useMessagesStore.getState().sharing).toMatchObject({ total: 19, by: 'Brannoc Hale' });
    expect(useMessagesStore.getState().pendingFocus).toBe(true);
  });
});
