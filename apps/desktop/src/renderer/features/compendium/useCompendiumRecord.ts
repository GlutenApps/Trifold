import { useEffect, useState } from 'react';
import type { CompendiumRecord } from '@trifold/schema';

/**
 * One compendium record by id, fetched from main: undefined while it loads (or when there is no
 * id), null when the record is not in the compendium or the read failed, else the record. A new
 * id reads as undefined until its own answer lands; an answer for an id no longer asked for is
 * dropped.
 */
export function useCompendiumRecord(
  id: string | null | undefined,
): CompendiumRecord | null | undefined {
  const [found, setFound] = useState<{ id: string; record: CompendiumRecord | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    void window.trifold.compendium
      .get(id)
      .catch(() => null)
      .then((record) => {
        if (live) setFound({ id, record });
      });
    return () => {
      live = false;
    };
  }, [id]);
  return id && found?.id === id ? found.record : undefined;
}
