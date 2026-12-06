import { useEffect, useState } from 'react';
import { classDefinitionsFrom, type ClassDefinitions } from '@trifold/rules';
import type { JoinedSummary } from '@trifold/api';
import type { Character, CharacterEdition, ClassRecord, CompendiumRecord } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useSourcesStore } from '../../stores/sourcesStore';

/**
 * The classes and subclasses a character may use (ADR 0085), for the rules check, the builder
 * and Level up alike: every class the compendium shows for the edition (imported, homebrew and
 * the bundled SRD, a key's highest-priority record first, as the compendium lists it), with the
 * SRD's behind them. A book's class that cannot be read falls back to the SRD's. Read once for
 * each edition and content set, and again when the compendium changes: its sources, or a record
 * edited or removed in the compendium's own editor (a homebrew class).
 *
 * A content set (ADR 0086) is named by the campaign it is for (`contentFor`): a character's
 * campaign limits what is read to what its Player Character Content gives, null reads the whole
 * Library, and undefined keeps the open campaign's scope, as any compendium search does.
 */

const loaded = new Map<string, Promise<ClassDefinitions>>();
const NONE: ClassDefinitions = { classes: [], subclasses: [] };
const SRD_IDS: ReadonlySet<string> = new Set(['srd-2024', 'srd-2014']);

useSourcesStore.subscribe((now, before) => {
  if (now.sources !== before.sources) loaded.clear();
});
// A campaign's setting or sharing changed (the GM's own, or a joined one's as its table sent it).
useCampaignStore.subscribe((now, before) => {
  if (now.current?.campaign.settings !== before.current?.campaign.settings) loaded.clear();
});
useJoinedStore.subscribe((now, before) => {
  if (now.joined !== before.joined) loaded.clear();
});
useCompendiumStore.subscribe((now, before) => {
  if (now.recordEdits !== before.recordEdits) loaded.clear();
});

const isClass = (r: CompendiumRecord | null): r is ClassRecord => r?.kind === 'class';

/**
 * The class records the compendium lists for an edition: the books' and the SRD's, apart.
 * `booksFailed` says the books could not be listed, so `books` is empty for that reason alone.
 */
async function classRecords(
  edition: CharacterEdition,
  contentFor: string | null | undefined,
): Promise<{ books: ClassRecord[]; srd: ClassRecord[]; booksFailed: boolean }> {
  const srdId = edition === '2014' ? 'srd-2014' : 'srd-2024';
  const read = async (q: Parameters<typeof window.trifold.compendium.search>[0]) => {
    const found = await window.trifold.compendium.search(
      contentFor === undefined ? q : { ...q, contentFor },
    );
    return found.rows;
  };
  let booksFailed = false;
  const [listed, srdRows] = await Promise.all([
    read({ kind: 'class', edition, limit: 500 }).catch(() => {
      booksFailed = true;
      return [];
    }),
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
    booksFailed,
  };
}

/** The definitions, and whether they are all there: not when the books could not be listed. */
async function load(
  edition: CharacterEdition,
  contentFor: string | null | undefined,
): Promise<{ defs: ClassDefinitions; whole: boolean }> {
  const { books, srd, booksFailed } = await classRecords(edition, contentFor);
  return { defs: classDefinitionsFrom(books, srd), whole: !booksFailed };
}

/**
 * The cache key for a content set: the open campaign's scope keys by the open campaign, which is
 * read from the store unless the caller already has it.
 */
const setKey = (
  contentFor: string | null | undefined,
  openCampaignId: string | null = currentCampaignId(),
) => (contentFor === undefined ? `open:${openCampaignId ?? ''}` : `for:${contentFor ?? ''}`);

/**
 * The definitions for an edition and content set. A failed or empty read is not kept, nor one
 * whose books could not be listed (the SRD's classes alone): each is tried again when asked.
 */
export function classDefinitions(
  edition: CharacterEdition,
  contentFor?: string | null,
): Promise<ClassDefinitions> {
  const key = `${edition}|${setKey(contentFor)}`;
  let p = loaded.get(key);
  if (!p) {
    const reading: Promise<ClassDefinitions> = load(edition, contentFor).then(
      ({ defs, whole }) => {
        if (!whole || !defs.classes.length) forget();
        return defs;
      },
      () => {
        forget();
        return NONE;
      },
    );
    const forget = () => {
      if (loaded.get(key) === reading) loaded.delete(key);
    };
    p = reading;
    loaded.set(key, p);
  }
  return p;
}

/** The open campaign's id, which the compendium filters by. */
export const currentCampaignId = () => useCampaignStore.getState().current?.campaign.id ?? null;

/**
 * The definitions for an edition and a character's content set, read again when the open
 * campaign, the sources or a compendium record change.
 */
export function useClassDefinitions(
  edition: CharacterEdition,
  contentFor?: string | null,
): ClassDefinitions | null {
  const campaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const sources = useSourcesStore((s) => s.sources);
  // Read again when what cleared the cache above changes, not only when the sheet remounts.
  const settings = useCampaignStore((s) => s.current?.campaign.settings);
  const joined = useJoinedStore((s) => s.joined);
  const recordEdits = useCompendiumStore((s) => s.recordEdits);
  const key = `${edition}|${setKey(contentFor, campaignId)}`;
  const [defs, setDefs] = useState<{ key: string; d: ClassDefinitions } | null>(null);
  useEffect(() => {
    let live = true;
    void classDefinitions(edition, contentFor).then((d) => live && setDefs({ key, d }));
    return () => {
      live = false;
    };
  }, [edition, contentFor, campaignId, sources, settings, joined, recordEdits, key]);
  return defs && defs.key === key ? defs.d : null;
}

/**
 * The campaign whose Player Character Content a character follows (ADR 0086): the joined
 * campaign it is linked to, else the one it was built for; null for neither, which reads the
 * whole Library. A character is checked against the campaign it plays in, never refused.
 */
export function contentForCharacter(
  character: Pick<Character, 'id' | 'builtFor'>,
  joined: readonly Pick<JoinedSummary, 'campaignId' | 'characterId'>[],
): string | null {
  const linked = joined.find((j) => j.characterId === character.id);
  return linked?.campaignId ?? character.builtFor?.campaignId ?? null;
}

/** `contentForCharacter`, following the joined campaigns' links. */
export function useContentFor(character: Pick<Character, 'id' | 'builtFor'>): string | null {
  const joined = useJoinedStore((s) => s.joined);
  return contentForCharacter(character, joined);
}

/** The book to name beside a class or subclass: none for the bundled SRD's. */
export function bookOf(option: { book?: string; sourceId?: string }): string {
  return option.sourceId && SRD_IDS.has(option.sourceId) ? '' : (option.book ?? '');
}
