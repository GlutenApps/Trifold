import { useEffect, useMemo, useState } from 'react';
import {
  checkSheet,
  classDefinitionsFrom,
  type CheckDefinitions,
  type Finding,
} from '@trifold/rules';
import type { Character, CharacterEdition, ClassRecord, CompendiumRecord } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { recordsOf } from './builder/options';

/**
 * The rules check on a sheet (ADR 0085): the classes and subclasses for the character's edition,
 * from every book the compendium shows (imported, homebrew and the bundled SRD, a key's
 * highest-priority record first, as the compendium lists it), and the findings for the sheet.
 * A book's class that cannot be read falls back to the SRD's. Read once for each edition and
 * open campaign, and again when the compendium's sources change.
 */

const loaded = new Map<string, Promise<CheckDefinitions>>();
const NONE: CheckDefinitions = { classes: [], subclasses: [] };
const SRD_IDS = new Set(['srd-2024', 'srd-2014']);

useSourcesStore.subscribe((now, before) => {
  if (now.sources !== before.sources) loaded.clear();
});

const isClass = (r: CompendiumRecord | null): r is ClassRecord => r?.kind === 'class';

/** The class records the compendium lists for an edition, other than the SRD's. */
async function bookClasses(edition: CharacterEdition): Promise<ClassRecord[]> {
  const found = await window.trifold.compendium.search({ kind: 'class', edition, limit: 500 });
  const rows = found.rows.filter((r) => !SRD_IDS.has(r.sourceId));
  const records = await Promise.all(rows.map((r) => window.trifold.compendium.get(r.id)));
  return records.filter(isClass);
}

async function load(edition: CharacterEdition): Promise<CheckDefinitions> {
  const [books, srd] = await Promise.all([
    bookClasses(edition).catch(() => []),
    recordsOf('class', edition === '2014' ? 'srd-2014' : 'srd-2024'),
  ]);
  return classDefinitionsFrom(books, srd.filter(isClass));
}

/** The definitions for an edition; a failed or empty read is tried again next time. */
export function checkDefinitions(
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

/** The rules check's findings for a Trifold character's sheet; none for an External one. */
export function useClassCheck(character: Character): Finding[] {
  const [defs, setDefs] = useState<{ key: string; d: CheckDefinitions } | null>(null);
  const edition = character.edition;
  const campaignId = useCampaignStore((s) => s.current?.campaign.id ?? null);
  const sources = useSourcesStore((s) => s.sources);
  const key = `${edition}|${campaignId ?? ''}`;
  useEffect(() => {
    let live = true;
    void checkDefinitions(edition, campaignId).then((d) => live && setDefs({ key, d }));
    return () => {
      live = false;
    };
  }, [edition, campaignId, sources, key]);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  return useMemo(
    () => (sheet && defs && defs.key === key ? checkSheet(sheet, defs.d, edition) : []),
    [sheet, defs, key, edition],
  );
}
