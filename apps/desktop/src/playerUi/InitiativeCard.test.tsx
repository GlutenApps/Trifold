import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureView } from '@trifold/api';
import { INTENT_LIMITS } from '@trifold/rules';
import { InitiativeCard } from './InitiativeCard';

/** The initiative a player types is held to what the table accepts, so nothing sent is refused. */
describe('InitiativeCard', () => {
  const creature = { kind: 'pc', id: 'p1', name: 'Brannoc' } as unknown as CreatureView;

  async function typed(value: string) {
    const onSubmit = vi.fn();
    const view = render(<InitiativeCard creature={creature} onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Initiative'), value);
    const submit = screen.getByRole('button', { name: 'Submit' });
    const enabled = !(submit as HTMLButtonElement).disabled;
    if (enabled) await userEvent.click(submit);
    view.unmount();
    return { enabled, onSubmit };
  }

  it('sends a number inside the table’s range, at both ends', async () => {
    const { min, max } = INTENT_LIMITS.initiative;
    for (const n of [min, 0, 17, max]) {
      const { enabled, onSubmit } = await typed(String(n));
      expect(enabled).toBe(true);
      expect(onSubmit).toHaveBeenCalledWith(n);
    }
  });

  it('does not offer to send a number the table would refuse', async () => {
    const { min, max } = INTENT_LIMITS.initiative;
    for (const n of [min - 1, max + 1, 75, -99]) {
      const { enabled, onSubmit } = await typed(String(n));
      expect(enabled).toBe(false);
      expect(onSubmit).not.toHaveBeenCalled();
    }
  });
});
