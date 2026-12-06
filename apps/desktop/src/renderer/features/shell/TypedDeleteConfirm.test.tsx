import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TypedDeleteConfirm } from './TypedDeleteConfirm';

describe('TypedDeleteConfirm', () => {
  const show = (extra: { className?: string; testId?: string } = {}) => {
    const onDelete = vi.fn();
    const onCancel = vi.fn();
    const above = vi.fn();
    const { container } = render(
      // A listener above the form stands for the panel the form sits in.
      <div onKeyDown={above}>
        <TypedDeleteConfirm
          name="Old Bridge"
          action="Delete campaign"
          onDelete={onDelete}
          onCancel={onCancel}
          {...extra}
        >
          Delete <strong>Old Bridge</strong> and everything in it. Type DELETE to confirm.
        </TypedDeleteConfirm>
      </div>,
    );
    return { onDelete, onCancel, above, form: container.querySelector('form')! };
  };

  it('deletes only once DELETE is typed, by the button or Enter', () => {
    const { onDelete, form } = show();
    expect(form).toHaveClass('campaign-delete');
    expect(form).not.toHaveAttribute('data-testid');
    expect(form).toHaveTextContent(
      'Delete Old Bridge and everything in it. Type DELETE to confirm.',
    );
    const field = screen.getByRole('textbox', { name: 'Type DELETE to delete Old Bridge' });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('placeholder', 'DELETE');
    const button = screen.getByRole('button', { name: 'Delete campaign' });
    expect(button).toHaveClass('btn', 'danger');
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: 'delete' } });
    fireEvent.submit(form);
    expect(button).toBeDisabled();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'DELETE' } });
    expect(button).toBeEnabled();
    fireEvent.submit(form);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('cancels on Keep or Escape, and keeps Escape from the panel around it', () => {
    const { onCancel, onDelete, above } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    const field = screen.getByRole('textbox', { name: 'Type DELETE to delete Old Bridge' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(above).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'a' });
    expect(above).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('takes a class and a test id beside its own', () => {
    const { form } = show({ className: 'book-delete', testId: 'delete-books' });
    expect(form).toHaveClass('campaign-delete', 'book-delete');
    expect(screen.getByTestId('delete-books')).toBe(form);
  });
});
