import type { PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startResizeDrag } from './resizeDrag';

/** A divider with a drag started on it; jsdom has no pointer capture, so that part is a stub. */
function startDrag() {
  const target = document.createElement('div');
  target.setPointerCapture = vi.fn();
  document.body.append(target);
  const move = vi.fn();
  const press = { currentTarget: target, pointerId: 1, preventDefault: vi.fn() };
  startResizeDrag(press as unknown as ReactPointerEvent<HTMLElement>, move);
  return { target, move };
}

describe('startResizeDrag', () => {
  afterEach(() => {
    document.body.classList.remove('resizing');
    document.body.replaceChildren();
  });

  it('marks the body and hears moves until the button comes up', () => {
    const { target, move } = startDrag();
    expect(target.setPointerCapture).toHaveBeenCalledWith(1);
    expect(document.body).toHaveClass('resizing');
    target.dispatchEvent(new Event('pointermove'));
    expect(move).toHaveBeenCalledTimes(1);

    target.dispatchEvent(new Event('pointerup'));
    expect(document.body).not.toHaveClass('resizing');
    target.dispatchEvent(new Event('pointermove'));
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('ends a cancelled drag the same way', () => {
    const { target, move } = startDrag();
    target.dispatchEvent(new Event('pointercancel'));
    expect(document.body).not.toHaveClass('resizing');
    target.dispatchEvent(new Event('pointermove'));
    expect(move).not.toHaveBeenCalled();
  });
});
