import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import type { Sheet } from '@trifold/schema';
import { AwayStatus } from './AwayStatus';

/** Playing from the Library (ADR 0090): HP, conditions and death saves kept on the sheet. */

const down: Sheet = {
  ...blankSheet(),
  classes: [{ name: 'Fighter', subclass: '', level: 1 }],
  status: { currentHp: 0 },
};

describe('AwayStatus', () => {
  it('keeps both of two quick death save marks made before it is drawn again', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    // The store has the change at once, but the turn bar is not drawn again between the clicks.
    let now = down;
    render(
      <AwayStatus
        name="Lamplighter"
        sheet={down}
        latest={() => now}
        maxHp={12}
        edition="2024"
        heldAt={null}
        onChange={(next) => {
          now = next;
          seen(next);
        }}
        onHp={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Success 1' }));
    await user.click(screen.getByRole('button', { name: 'Failure 1' }));
    expect((seen.mock.lastCall![0] as Sheet).status?.deathSaves).toEqual({
      successes: 1,
      failures: 1,
    });
  });
});
