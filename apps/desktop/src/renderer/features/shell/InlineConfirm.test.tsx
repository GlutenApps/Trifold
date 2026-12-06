import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InlineConfirm } from './InlineConfirm';

describe('InlineConfirm', () => {
  it('asks "Delete name?" with a danger Delete and a focused Keep', () => {
    const onConfirm = vi.fn();
    const onKeep = vi.fn();
    render(<InlineConfirm name="Goblin" onConfirm={onConfirm} onKeep={onKeep} />);
    const group = screen.getByRole('group', { name: 'Delete Goblin?' });
    expect(group).toHaveTextContent('Delete Goblin?');
    const action = screen.getByRole('button', { name: 'Delete' });
    expect(action).toHaveClass('btn', 'small', 'danger');
    const keep = screen.getByRole('button', { name: 'Keep' });
    expect(keep).toHaveClass('btn', 'small');
    expect(keep).toHaveFocus();
    fireEvent.click(action);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(keep, { key: 'Escape' });
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('takes a verb and a question, the verb on the button', () => {
    render(
      <InlineConfirm
        name="the backup"
        verb="Restore"
        question="Overwrite the Library with this backup?"
        onConfirm={vi.fn()}
        onKeep={vi.fn()}
      />,
    );
    expect(screen.getByRole('group', { name: 'Restore the backup?' })).toHaveTextContent(
      'Overwrite the Library with this backup?',
    );
    expect(screen.getByRole('button', { name: 'Restore' })).toHaveClass('danger');
  });

  it('takes the action’s own words and tone, and the cancel’s', () => {
    const onKeep = vi.fn();
    render(
      <InlineConfirm
        name="a copy"
        verb="Make"
        action="Make a copy"
        tone="primary"
        keep="Leave it"
        onConfirm={vi.fn()}
        onKeep={onKeep}
      />,
    );
    expect(screen.getByRole('group', { name: 'Make a copy?' })).toBeInTheDocument();
    const action = screen.getByRole('button', { name: 'Make a copy' });
    expect(action).toHaveClass('btn', 'small', 'primary');
    expect(action).not.toHaveClass('danger');
    const keep = screen.getByRole('button', { name: 'Leave it' });
    expect(keep).toHaveFocus();
    fireEvent.click(keep);
    expect(onKeep).toHaveBeenCalledTimes(1);
  });
});
