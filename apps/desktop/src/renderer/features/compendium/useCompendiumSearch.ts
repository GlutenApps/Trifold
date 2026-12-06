import { useEffect, useRef, useState } from 'react';
import type { CompendiumRow } from '@trifold/api';
import type { RecordKind } from '@trifold/schema';

/** How long typing rests before the search is asked for. */
export const SEARCH_DELAY_MS = 150;

export interface CompendiumSearchOptions {
  limit: number;
  /** Passed on as given; left out, the search's own rule for editions holds. */
  collapse?: boolean;
  /**
   * Send the text as typed, spaces at its ends and all. Otherwise it is trimmed first. Either
   * way nothing is asked for while it is blank.
   */
  asTyped?: boolean;
  /** Told of a search that failed, after the rows are cleared. */
  onError?: (err: unknown) => void;
}

/**
 * Search as you type: compendium rows of one kind for the text in a box, asked for once typing
 * has rested for a moment. An empty box has no rows; an answer for earlier text, or one that
 * arrives after the box is cleared or gone, is dropped; a failed search leaves no rows.
 */
export function useCompendiumSearch(
  kind: RecordKind,
  text: string,
  { limit, collapse, asTyped = false, onError }: CompendiumSearchOptions,
): CompendiumRow[] {
  const [rows, setRows] = useState<CompendiumRow[]>([]);
  const failed = useRef(onError);
  failed.current = onError;

  useEffect(() => {
    const q = text.trim();
    if (!q) {
      setRows([]);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      void window.trifold.compendium
        .search({
          kind,
          text: asTyped ? text : q,
          limit,
          ...(collapse === undefined ? {} : { collapse }),
        })
        .then((r) => {
          if (!stale) setRows(r.rows);
        })
        .catch((err: unknown) => {
          if (stale) return;
          setRows([]);
          failed.current?.(err);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [text, kind, limit, collapse, asTyped]);

  return rows;
}
