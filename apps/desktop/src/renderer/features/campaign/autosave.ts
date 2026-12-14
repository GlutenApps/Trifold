import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelSave, scheduleSave } from '../../stores/pendingSaves';

/** How long after the last keystroke a note or template is written to disk (ADR 0010). */
export const AUTOSAVE_MS = 500;
/** How long after the last keystroke a session's log is written. */
export const SESSION_AUTOSAVE_MS = 600;
/** How long after the last change the encounter builder's draft and the combat notes are written. */
export const BUILDER_AUTOSAVE_MS = 400;

/**
 * An editor's waiting changes to one stored item, saved shortly after the last change (and at
 * once on unmount) through the pending-save registry so a backup can flush them first (ADR 0015).
 * Patches pile up until the save, which merges them onto the item as the caller holds it now, so
 * a move that lands while typing is not undone by the next flush. An item that is gone is never
 * written: main writes anything that has an id, so a late save would bring a deleted item back,
 * or put the last campaign's item into the one just opened.
 *
 * A save that fails (it rejects, or resolves null as the stores do after showing their banner)
 * keeps its patch, under anything typed since, and marks the draft `failed`: the next change,
 * blur or leaving the item sends it again. Nothing retries on a timer, since a write that is
 * refused (a file from a newer Trifold) would fail for ever.
 */
export function useAutosavedDraft<T extends { id: string }, P extends object>({
  item,
  exists,
  save,
  merge,
  delay = AUTOSAVE_MS,
}: {
  item: T;
  /** Whether the item is in its store now, read from the store and not from a render. */
  exists(id: string): boolean;
  /** Writes the item; a rejection or a null answer is a failed save. */
  save(merged: T): Promise<unknown> | void;
  /** The item to write: the waiting patch laid onto the item as it is now. */
  merge(latest: T, patch: P): T;
  delay?: number;
}) {
  const [dirty, setDirty] = useState(false);
  /** The last save failed and its changes are still waiting. */
  const [failed, setFailed] = useState(false);
  const latest = useRef(item);
  latest.current = item;
  const pending = useRef<P | null>(null);
  /** This editor's slot in the pending-save registry. */
  const timer = useRef({});
  /** A delete of this item is with main: nothing is written until it answers. */
  const removing = useRef(false);
  const calls = useRef({ exists, save, merge });
  calls.current = { exists, save, merge };

  const flush = useCallback(async (): Promise<void> => {
    cancelSave(timer);
    if (removing.current) return;
    const patch = pending.current;
    if (!patch) return;
    pending.current = null;
    setDirty(false);
    const { exists, save, merge } = calls.current;
    if (!exists(latest.current.id)) return;
    let saved: unknown;
    try {
      saved = await save(merge(latest.current, patch));
    } catch {
      saved = null;
    }
    if (saved !== null) {
      setFailed(false);
      return;
    }
    // Kept for the next try, with whatever was typed while it was being written on top.
    const since = pending.current;
    pending.current = since ? (Object.assign({}, patch, since) as P) : patch;
    setDirty(true);
    setFailed(true);
  }, []);

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  const update = (patch: P) => {
    pending.current = { ...pending.current, ...patch };
    setDirty(true);
    scheduleSave(timer, flush, delay);
  };

  /** Runs a delete of this item with its waiting save held back, then dropped with the item. */
  const removeWith = async (remove: () => Promise<void>) => {
    cancelSave(timer);
    removing.current = true;
    try {
      await remove();
    } finally {
      removing.current = false;
    }
    // Still here: the delete failed, so an edit that was waiting waits again.
    if (pending.current && calls.current.exists(latest.current.id))
      scheduleSave(timer, flush, delay);
    else pending.current = null;
  };

  return { dirty, failed, update, flush, removeWith };
}
