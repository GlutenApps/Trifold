import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClientView } from '@trifold/api';
import type { Connection } from './connection';
import { Picker } from './Picker';

/** Pick your character: what a claim does when the link drops under it. */
const view = {
  picker: [{ kind: 'pc', id: 'p1', name: 'Thora', inUse: false, holderOnline: false }],
  reclaimMode: 'open',
} as unknown as ClientView;

const connection = (link: Connection['link'], send = vi.fn()): Connection => ({
  link,
  view,
  error: null,
  clearError: vi.fn(),
  waiting: null,
  released: null,
  clearReleased: vi.fn(),
  dragEnded: null,
  sheetAnswer: null,
  send,
});

describe('Picker', () => {
  it('lets a character be picked again after the link dropped on a claim', async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    const { rerender } = render(
      <Picker view={view} conn={connection('open', send)} deviceName="Sam" />,
    );
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'claim', creatureId: 'p1' }));
    // Waiting for the answer: no second pick.
    expect(screen.getByRole('button', { name: /Thora/ })).toBeDisabled();

    // The claim was lost with the link; no answer and no error will come for it.
    rerender(<Picker view={view} conn={connection('connecting', send)} deviceName="Sam" />);
    rerender(<Picker view={view} conn={connection('open', send)} deviceName="Sam" />);
    expect(screen.getByRole('button', { name: /Thora/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /Thora/ }));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('is the page’s main under an h1 on its own page, and a plain block under an h2 in a panel', () => {
    const page = render(<Picker view={view} conn={connection('open', vi.fn())} />);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Pick your character' })).toBeVisible();
    page.unmount();

    render(<Picker view={view} conn={connection('open', vi.fn())} deviceName="Sam" host="panel" />);
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Pick your character' })).toBeVisible();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});
