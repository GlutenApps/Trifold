import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

/** While `open`, a mouse press anywhere outside `ref` calls `close`. */
export function useOutsideMouseDown(
  ref: RefObject<HTMLElement>,
  open: boolean,
  close: () => void,
): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, ref]);
}

/**
 * A menu button's anchor: the ref and key handler for the element around the button and its
 * menu. Opening focuses the first item (unless `focusFirst` is off); a press outside closes it,
 * and so does Escape inside, which goes no further.
 */
export function useMenuAnchor<E extends HTMLElement>(
  open: boolean,
  close: () => void,
  focusFirst = true,
): { ref: RefObject<E>; onKeyDown(e: KeyboardEvent): void } {
  const ref = useRef<E>(null);
  useEffect(() => {
    if (open && focusFirst) {
      ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    }
  }, [open, focusFirst]);
  useOutsideMouseDown(ref, open, close);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      close();
    }
  };
  return { ref, onKeyDown };
}
