import { useEffect, useState, useSyncExternalStore } from 'react';
import { recordForEdition } from '@trifold/rules';
import type { CharacterEdition, CompendiumRecord, SheetRef } from '@trifold/schema';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useSourcesStore } from '../../stores/sourcesStore';

/**
 * Facts a sheet row needs from its linked compendium record (docs/CHARACTER-SHEET.md): the
 * reader spells and items both use, and the hook that reads them for the rows on a sheet. A
 * record is read once and kept until the compendium changes: its sources (a book imported,
 * switched or removed), or a record edited or removed in the compendium's own editor. The rows
 * on a sheet that is open are then read again.
 */

type FactKind = 'spell' | 'item';

export interface RecordFacts<T> {
  /**
   * The record's facts; null when the record is gone or could not be read. What was found, and
   * that a record is gone, is kept; a read that failed is not, and is tried again when asked.
   */
  read(ref: SheetRef, edition?: CharacterEdition): Promise<T | null>;
  /** Forgets what was read, for tests. */
  clear(): void;
}

/** Every reader's `clear`, and who reads again after one. */
const readers = new Set<() => void>();
const listeners = new Set<() => void>();
let cleared = 0;

/** Forgets what every reader has read, and has the sheets that are open read again. */
export function clearRecordFacts(): void {
  for (const clear of readers) clear();
  cleared += 1;
  for (const heard of [...listeners]) heard();
}

function onCleared(heard: () => void): () => void {
  listeners.add(heard);
  return () => listeners.delete(heard);
}

useSourcesStore.subscribe((now, before) => {
  if (now.sources !== before.sources) clearRecordFacts();
});
useCompendiumStore.subscribe((now, before) => {
  if (now.recordEdits !== before.recordEdits) clearRecordFacts();
});

/**
 * A reader of one kind of record's facts. `keyOf` names a link in what is kept; `facts` takes
 * them from the record. With the character's edition, the record is the one `recordForEdition`
 * picks, kept apart from the other edition's.
 */
export function recordFacts<K extends FactKind, T>(
  kind: K,
  keyOf: (ref: SheetRef) => string,
  facts: (record: Extract<CompendiumRecord, { kind: K }>) => T,
): RecordFacts<T> {
  const cache = new Map<string, Promise<T | null>>();
  const clear = () => cache.clear();
  readers.add(clear);
  return {
    read(ref, edition) {
      const key = `${edition ?? ''}|${keyOf(ref)}`;
      let found = cache.get(key);
      if (!found) {
        const reading: Promise<T | null> = window.trifold.compendium
          .findByKey(kind, ref.key)
          .then((records) => {
            const record = recordForEdition(
              records.filter((r): r is Extract<CompendiumRecord, { kind: K }> => r.kind === kind),
              edition,
            );
            return record ? facts(record) : null;
          })
          .catch(() => {
            if (cache.get(key) === reading) cache.delete(key);
            return null;
          });
        found = reading;
        cache.set(key, found);
      }
      return found;
    },
    clear,
  };
}

/**
 * The facts for each of these linked rows, by row id, as they are read, and read again when
 * what was kept is cleared; a row whose record is gone has none. Every row handed in must have
 * its `ref`. With `emptyWhenNone`, having no rows empties the map; without it, the last rows'
 * facts stay. `edition` is the character's, for `recordForEdition`.
 */
export function useFactsById<T>(
  rows: readonly { id: string; ref?: SheetRef | undefined }[],
  read: (ref: SheetRef, edition?: CharacterEdition) => Promise<T | null>,
  emptyWhenNone: boolean,
  edition?: CharacterEdition,
): ReadonlyMap<string, T> {
  const [facts, setFacts] = useState<ReadonlyMap<string, T>>(new Map());
  const rowKeys = rows.map((r) => `${r.id}:${r.ref!.key}`).join('|');
  const keys = rowKeys && `${edition ?? ''}|${rowKeys}`;
  const readAgain = useSyncExternalStore(onCleared, () => cleared);
  useEffect(() => {
    if (!keys) {
      if (emptyWhenNone) setFacts(new Map());
      return;
    }
    let live = true;
    void Promise.all(
      rows.map((r) => read(r.ref!, edition).then((found) => ({ id: r.id, found }))),
    ).then((read) => {
      if (!live) return;
      const next = new Map<string, T>();
      for (const { id, found } of read) if (found !== null) next.set(id, found);
      setFacts(next);
    });
    return () => {
      live = false;
    };
    // `keys` stands for the rows read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, readAgain]);
  return facts;
}
