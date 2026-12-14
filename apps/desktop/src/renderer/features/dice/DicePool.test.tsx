import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRollLogStore, type RollLogEntry } from '../../stores/rollLogStore';
import { DicePool } from './DicePool';

const roll = (
  total: number,
  more: Partial<RollLogEntry> = {},
): Omit<RollLogEntry, 'id' | 'at'> => ({
  kind: 'dice',
  label: `roll of ${total}`,
  expression: '1d20',
  total,
  faces: `1d20: ${total}`,
  source: 'pool',
  ...more,
});

describe('DicePool (compact)', () => {
  beforeEach(() => {
    useRollLogStore.setState({ entries: [] });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({ matches: true })),
    });
  });

  it("keeps the strip's last roll on this console's own roll when a player rolls at the table", () => {
    render(<DicePool compact />);
    act(() => void useRollLogStore.getState().add(roll(17)));
    expect(screen.getByLabelText('Last roll')).toHaveTextContent('17');
    act(() => void useRollLogStore.getState().add(roll(4, { source: 'table', actor: 'Tamsin' })));
    expect(screen.getByLabelText('Last roll')).toHaveTextContent('17');
    expect(screen.getByLabelText('Last roll')).toHaveAttribute('title', 'roll of 17');
    // A table roll this player made is theirs.
    act(() => void useRollLogStore.getState().add(roll(9, { source: 'table', mine: true })));
    expect(screen.getByLabelText('Last roll')).toHaveTextContent('9');
  });
});
