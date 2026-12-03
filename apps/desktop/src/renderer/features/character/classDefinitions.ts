import { useEffect, useState } from 'react';
import { classDefinitionsFrom, type CheckDefinitions } from '@trifold/rules';
import type { CharacterEdition, ClassRecord, CompendiumRecord } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useSourcesStore } from '../../stores/sourcesStore';

/**
 * The classes and subclasses a character may use (ADR 0085), for the rules check, the builder
 * and Level up alike: every class the compendium shows for the edition (imported, homebrew and
 * the bundled SRD, a key's highest-priority record first, as the compendium lists it), with the
 * SRD's behind them. A book's class that cannot be read falls back to the SRD's. Read once for
 * each edition and open campaign, and again when the compendium's sources change.
 */

const loaded = new Map<string, Promise<CheckDefinitions>>();
const NONE: CheckDefinitions = { classes: [], subclasses: [] };
export const SRD_IDS: ReadonlySet<string> = new Set(['srd-2024', 'srd-2014']);

useSourcesStore.subscribe((now, before) => {
  if (now.sources !== before.sources) loaded.clear();
});

const isClass = (r: CompendiumRecord | null): r is ClassRecord => r?.kind === 'class';

/** The class records the compendium lists for an edition: the books' and the SRD's, apart. */
async function classRecords(
  edition: CharacterEdition,
): Promise<{ books: ClassRecord[]; srd: ClassRecord[] }> {
  const srdId = edition === '2014' ? 'srd-2014' : 'srd-2024';
  const read = async (q: Parameters<typeof window.trifold.compendium.search>[0]) => {
    const found = await window.trifold.compendium.search(q);
    return found.rows;
  };
  const [listed, srdRows] = await Promise.all([
    read({ kind: 'class', edition, limit: 500 }).catch(() => []),
    read({ kind: 'class', edition, sourceIds: [srdId], limit: 500 }),
  ]);
  const get = (rows: Array<{ id: string }>) =>
    Promise.all(rows.map((r) => window.trifold.compendium.get(r.id)));
  const [books, srd] = await Promise.all([
    get(listed.filter((r) => !SRD_IDS.has(r.sourceId))),
    get(srdRows),
  ]);
  return {
    books: books.filter(isClass),
    srd: srd.filter((r): r is ClassRecord => isClass(r) && r.sourceId === srdId),
  };
}

async function load(edition: CharacterEdition): Promise<CheckDefinitions> {
  const { books, srd } = await classRecords(edition);
  return classDefinitionsFrom(books, srd);
}

/** The definitions for an edition; a failed or empty read is tried again next time. */
export function classDefinitions(
  edition: CharacterEdition,
  campaignId: string | null = null,
): Promise<CheckDefinitions> {
  const key = `${edition}|${campaignId ?? ''}`;
  let p = loaded.get(key);
  if (!p) {
    p = load(edition).then(
      (d) => {
        if (!d.classes.length) loaded.delete(key);
        return d;
      },
      () => {
        loaded.delete(key);
        return NONE;
      },
    );
    loaded.set(key, p);
  }
  return p;
}

/** The open campaign's id, which the compendium filters by. */
export const currentCampaignId = () => useCampaignStore.getState().current?.campaign.id ?? null;

/** The definitions for an edition, read again when the campaign or the sources change. */
export function useClassDefinitions(edition: CharacterEdition): CheckDefinitions | null {
  const campaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const sources = useSourcesStore((s) => s.sources);
  const key = `${edition}|${campaignId ?? ''}`;
  const [defs, setDefs] = useState<{ key: string; d: CheckDefinitions } | null>(null);
  useEffect(() => {
    let live = true;
    void classDefinitions(edition, campaignId).then((d) => live && setDefs({ key, d }));
    return () => {
      live = false;
    };
  }, [edition, campaignId, sources, key]);
  return defs && defs.key === key ? defs.d : null;
}

/** The book to name beside a class or subclass: none for the bundled SRD's. */
export function bookOf(option: { book?: string; sourceId?: string }): string {
  return option.sourceId && SRD_IDS.has(option.sourceId) ? '' : (option.book ?? '');
}
