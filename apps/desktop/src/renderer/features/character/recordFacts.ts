import { useEffect, useState } from 'react';
import type { CompendiumRecord, SheetRef } from '@trifold/schema';

/**
 * Facts a sheet row needs from its linked compendium record, read once per record and kept for
 * the session (docs/CHARACTER-SHEET.md): the reader spells and items both use, and the hook that
 * reads them for the rows on a sheet.
 */

type FactKind = 'spell' | 'item';

export interface RecordFacts<T> {
  /** The record's facts; null when the record is gone or could not be read. Kept either way. */
  read(ref: SheetRef): Promise<T | null>;
  /** Forgets what was read, for tests. */
  clear(): void;
}

/**
 * A reader of one kind of record's facts. `keyOf` names a link in what is kept; `facts` takes
 * them from the record.
 */
export function recordFacts<K extends FactKind, T>(
  kind: K,
  keyOf: (ref: SheetRef) => string,
  facts: (record: Extract<CompendiumRecord, { kind: K }>) => T,
): RecordFacts<T> {
  const cache = new Map<string, Promise<T | null>>();
  return {
    read(ref) {
      const key = keyOf(ref);
      let found = cache.get(key);
      if (!found) {
        found = window.trifold.compendium
          .findByKey(kind, ref.key)
          .then((records) => {
            const record = records.find(
              (r): r is Extract<CompendiumRecord, { kind: K }> => r.kind === kind,
            );
            return record ? facts(record) : null;
          })
          .catch(() => null);
        cache.set(key, found);
      }
      return found;
    },
    clear() {
      cache.clear();
    },
  };
}

/**
 * The facts for each of these linked rows, by row id, as they are read; a row whose record is
 * gone has none. Every row handed in must have its `ref`. With `emptyWhenNone`, having no rows
 * empties the map; without it, the last rows' facts stay.
 */
export function useFactsById<T>(
  rows: readonly { id: string; ref?: SheetRef | undefined }[],
  read: (ref: SheetRef) => Promise<T | null>,
  emptyWhenNone: boolean,
): ReadonlyMap<string, T> {
  const [facts, setFacts] = useState<ReadonlyMap<string, T>>(new Map());
  const keys = rows.map((r) => `${r.id}:${r.ref!.key}`).join('|');
  useEffect(() => {
    if (!keys) {
      if (emptyWhenNone) setFacts(new Map());
      return;
    }
    let live = true;
    void Promise.all(rows.map((r) => read(r.ref!).then((found) => ({ id: r.id, found })))).then(
      (read) => {
        if (!live) return;
        const next = new Map<string, T>();
        for (const { id, found } of read) if (found !== null) next.set(id, found);
        setFacts(next);
      },
    );
    return () => {
      live = false;
    };
    // `keys` stands for the rows read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return facts;
}
