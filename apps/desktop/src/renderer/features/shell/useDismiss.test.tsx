import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useMenuAnchor, useOutsideMouseDown } from './useDismiss';

function Menu({ focusFirst, onOuterKey }: { focusFirst?: boolean; onOuterKey?(): void }) {
  const [open, setOpen] = useState(false);
  const { ref, onKeyDown } = useMenuAnchor<HTMLSpanElement>(open, () => setOpen(false), focusFirst);
  return (
    <div onKeyDown={onOuterKey}>
      <span ref={ref} onKeyDown={onKeyDown}>
        <button type="button" onClick={() => setOpen((v) => !v)}>
          Open
        </button>
        {open && (
          <div role="menu">
            <button type="button" role="menuitem">
              First
            </button>
          </div>
        )}
      </span>
      <button type="button">Elsewhere</button>
    </div>
  );
}

describe('useMenuAnchor', () => {
  it('focuses the first item on opening and closes on a press outside, not inside', () => {
    render(<Menu />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByRole('menuitem')).toHaveFocus();
    fireEvent.mouseDown(screen.getByRole('menuitem'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText('Elsewhere'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('leaves the focus alone when asked to', () => {
    render(<Menu focusFirst={false} />);
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByRole('menuitem')).not.toHaveFocus();
  });

  it('closes on Escape inside and keeps the key from going further, only while open', () => {
    const outer = vi.fn();
    render(<Menu onOuterKey={outer} />);
    fireEvent.keyDown(screen.getByText('Open'), { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(outer).toHaveBeenCalledTimes(1);
  });
});

describe('useOutsideMouseDown', () => {
  function Box({ open, close }: { open: boolean; close(): void }) {
    const ref = useRef<HTMLDivElement>(null);
    useOutsideMouseDown(ref, open, close);
    return <div ref={ref}>Inside</div>;
  }

  it('listens only while open', () => {
    const close = vi.fn();
    const { rerender } = render(<Box open={false} close={close} />);
    fireEvent.mouseDown(document.body);
    expect(close).not.toHaveBeenCalled();
    rerender(<Box open close={close} />);
    fireEvent.mouseDown(screen.getByText('Inside'));
    expect(close).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.body);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
