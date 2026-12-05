import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Starts a resize drag from a divider's pointer press: the divider captures the pointer, the
 * body is marked `resizing`, and `move` hears every pointer move until the button comes up.
 */
export function startResizeDrag(
  e: ReactPointerEvent<HTMLElement>,
  move: (ev: PointerEvent) => void,
): void {
  e.preventDefault();
  const target = e.currentTarget;
  target.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing');
  const up = () => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    document.body.classList.remove('resizing');
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
}
